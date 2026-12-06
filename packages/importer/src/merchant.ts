export interface NormalizedMerchant {
  merchantKey: string;
  merchant: string;
}

const US_STATES =
  'AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC';

const TWO_WORD_CITY_PREFIXES =
  'NEW|SAN|SANTA|LOS|LAS|FORT|FT|ST|SAINT|MOUNT|MT|PORT|WEST|EAST|NORTH|SOUTH|GRAND|SALT|PALM|LONG|LAKE|CAPE|EL|LA';

// Leading payment-processor and card-rail prefixes
const PROCESSOR_PREFIXES: readonly RegExp[] = [
  /^(?:SQ|TST|PAYPAL|PP|VENMO|SP|STRIPE|CKE|IN|WPY|IC|DD|UE|GH)\s*\*\s*/i,
  /^(?:POS\s+DEBIT|POS\s+PURCHASE|DEBIT\s+CARD\s+PURCHASE|DEBIT\s+PURCHASE|CHECKCARD|CHECK\s+CARD|PURCHASE|POS|DEBIT|ACH\s+DEBIT|ACH\s+CREDIT|RECURRING\s+CARD\s+PURCHASE)\s+/i,
];

// Leading PIN / terminal / reference code right after a rail prefix (e.g. "1293 SUNDIAL PIZZA")
const LEADING_REF_NUMBER = /^(?:#?\d{3,}|[A-Z]?\d{4,})\s+/i;

// Store number + trailing CITY ST (e.g. "#4471 SEATTLE WA", "0042 PORTLAND OR")
const STORE_AND_CITY_STATE_TAIL = new RegExp(
  `\\s+(?:#\\d+|\\d{3,})\\s+[A-Z][A-Z.'-]*(?:\\s+[A-Z][A-Z.'-]*)?\\s+(?:${US_STATES})\\s*$`,
  'i',
);

// Comma + CITY ST (e.g. ", SEATTLE WA", ", SAN FRANCISCO CA")
const COMMA_CITY_STATE_TAIL = new RegExp(
  `,\\s*[A-Z][A-Z.'-]*(?:\\s+[A-Z][A-Z.'-]*)?\\s+(?:${US_STATES})\\s*$`,
  'i',
);

// Two-word known-prefix CITY ST without comma/store delimiter (e.g. "SAN FRANCISCO CA")
const TWO_WORD_CITY_STATE_TAIL = new RegExp(
  `\\s+(?:${TWO_WORD_CITY_PREFIXES})\\s+[A-Z][A-Z.'-]*\\s+(?:${US_STATES})\\s*$`,
  'i',
);

// Single-word CITY ST without comma/store delimiter (e.g. "SEATTLE WA")
const ONE_WORD_CITY_STATE_TAIL = new RegExp(
  `\\s+[A-Z][A-Z.'-]{2,}\\s+(?:${US_STATES})\\s*$`,
  'i',
);

// Trailing store numbers, account tails, and long digit runs
const TRAILING_STORE_OR_DIGITS = /(?:,\s*|\s+)(?:#\d+|\d{3,})\s*$/;

// Inline store numbers like "#4471" or long digit runs (5+ digits)
const INLINE_STORE_NUMBER = /\s+#\d+\b/g;
const INLINE_LONG_DIGITS = /\s+\d{5,}\b/g;

// Trailing corporate entity suffixes (optional leading comma)
const CORPORATE_SUFFIX_TAIL =
  /(?:,\s*|\s+)(?:INC\.?|LLC\.?|L\.L\.C\.?|CORP\.?|CORPORATION|LTD\.?|LIMITED|LP|LLP|PLC|GROUP)\.?$/i;

// Trailing billing / autopay / frequency noise
const BILLING_TAIL =
  /\s+(?:AUTOPAY|AUTO-PAY|AUTO\s+PAY|ANNUAL|MONTHLY|RECURRING|BILL\s*PAY|BILLPAY|WEB\s+PMT|ONLINE\s+PMT|EPAY)$/i;

const MINOR_TITLE_WORDS = new Set([
  'a',
  'an',
  'and',
  'at',
  'by',
  'for',
  'from',
  'in',
  'of',
  'on',
  'or',
  'the',
  'to',
]);

function collapseSpaces(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

function capitalizeSegment(segment: string): string {
  if (segment.length === 0) return segment;
  const first = segment.charAt(0).toUpperCase();
  const rest = segment.slice(1).toLowerCase();
  return first + rest;
}

function toDisplayName(cleaned: string): string {
  if (cleaned.length === 0) return '';
  const tokens = cleaned.split(' ');
  return tokens
    .map((token, idx) => {
      const lower = token.toLowerCase();
      if (idx > 0 && MINOR_TITLE_WORDS.has(lower)) {
        return lower;
      }
      // Preserve punctuation boundaries such as hyphens ("Non-Network")
      return token
        .split('-')
        .map((part) => capitalizeSegment(part))
        .join('-');
    })
    .join(' ');
}

function stripIfNonEmpty(current: string, pattern: RegExp): string {
  const next = current.replace(pattern, '').trim();
  return next.length > 0 ? next : current;
}

/**
 * Normalizes a raw bank/card payee string (falling back to memo when payee is blank)
 * into a canonical lowercase `merchantKey` and Title-Case display `merchant`.
 *
 * Pure and platform-free: strips processor prefixes (`SQ *`, `TST*`, `PAYPAL *`,
 * `POS DEBIT`), store numbers, long digit runs, trailing `CITY ST`, quotes,
 * corporate suffixes (`INC`, `LLC`, `GROUP`), and billing tails (`AUTOPAY`, `ANNUAL`).
 */
export function normalizeMerchant(
  payee: string,
  memo?: string,
): NormalizedMerchant {
  const raw = payee.trim().length > 0 ? payee : (memo ?? '');
  let s = collapseSpaces(raw.replace(/["'`]/g, ''));
  if (s.length === 0) {
    return { merchantKey: '', merchant: '' };
  }

  // 1. Strip processor / rail prefixes iteratively (e.g. "POS DEBIT 1293 ...")
  let prev = '';
  while (s !== prev) {
    prev = s;
    for (const re of PROCESSOR_PREFIXES) {
      const stripped = s.replace(re, '').trim();
      if (stripped.length > 0 && stripped !== s) {
        s = stripped;
        // Drop an immediately following PIN / reference number (e.g. "POS DEBIT 1293 ...")
        const afterRef = s.replace(LEADING_REF_NUMBER, '').trim();
        if (afterRef.length > 0) {
          s = afterRef;
        }
      }
    }
  }

  // 2. Strip trailing CITY ST (preferring explicit delimiters: store# or comma first)
  if (STORE_AND_CITY_STATE_TAIL.test(s)) {
    s = stripIfNonEmpty(s, STORE_AND_CITY_STATE_TAIL);
  } else if (COMMA_CITY_STATE_TAIL.test(s)) {
    s = stripIfNonEmpty(s, COMMA_CITY_STATE_TAIL);
  } else if (TWO_WORD_CITY_STATE_TAIL.test(s)) {
    s = stripIfNonEmpty(s, TWO_WORD_CITY_STATE_TAIL);
  } else if (ONE_WORD_CITY_STATE_TAIL.test(s)) {
    s = stripIfNonEmpty(s, ONE_WORD_CITY_STATE_TAIL);
  }

  // 3. Iteratively strip trailing digit runs, store numbers, billing tails, and corporate suffixes
  prev = '';
  while (s !== prev) {
    prev = s;
    s = stripIfNonEmpty(s, TRAILING_STORE_OR_DIGITS);
    s = stripIfNonEmpty(s, BILLING_TAIL);
    s = stripIfNonEmpty(s, CORPORATE_SUFFIX_TAIL);
  }

  // 4. Strip any remaining inline store numbers (#1234) or long digit runs
  s = stripIfNonEmpty(s, INLINE_STORE_NUMBER);
  s = stripIfNonEmpty(s, INLINE_LONG_DIGITS);

  // Clean trailing punctuation artifacts (e.g. dangling comma or dash) while keeping internal "," / "&"
  s = collapseSpaces(s).replace(/[\s,;-]+$/, '').trim();

  const merchantKey = s.toLowerCase();
  const merchant = toDisplayName(s);
  return { merchantKey, merchant };
}
