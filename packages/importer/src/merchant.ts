export interface NormalizedMerchant {
  merchantKey: string;
  merchant: string;
}

const US_STATES =
  'AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC';

const US_STATES_NO_CO = US_STATES.replace('|CO|', '|');

const TWO_WORD_CITY_PREFIXES =
  'NEW|SAN|SANTA|LOS|LAS|FORT|FT|ST|SAINT|MOUNT|MT|PORT|WEST|EAST|NORTH|SOUTH|GRAND|SALT|PALM|LONG|LAKE|CAPE|EL|LA';

// Leading payment-processor / platform prefixes where the merchant is what follows
const PROCESSOR_PREFIXES: readonly RegExp[] = [
  /^(?:SQ|TST|PAYPAL|PP|SP|STRIPE|GOOGLE)\s*\*\s*/i,
  /^(?:POS\s+DEBIT|POS\s+PURCHASE|DEBIT\s+CARD\s+PURCHASE|DEBIT\s+PURCHASE|CHECKCARD|CHECK\s+CARD|PURCHASE|POS|DEBIT|ACH\s+DEBIT|ACH\s+CREDIT|ACH\s+DEPOSIT|RECURRING\s+CARD\s+PURCHASE)\s+/i,
  /^ACH\s+(?!TRANSFER\b)/i,
];

// Leading PIN / terminal / reference code right after a rail prefix (e.g. "1293 SUNDIAL PIZZA")
const LEADING_REF_NUMBER = /^(?:#?\d{3,}|[A-Z]?\d{4,})\s+/i;

// Special-case Uber Eats with asterisk separator ("UBER *EATS ...") before generic *ref stripping
const UBER_EATS_STAR = /^UBER\s*\*\s*EATS\b/i;

// Trailing *<ref> descriptors (e.g. "AMZN Mktp US*2K3L", "UBER *TRIP HELP.UBER.COM", "DOORDASH*CHIPOTLE")
const ASTERISK_REF_TAIL = /\s*\*.*$/;

// Phone numbers: 10-digit (with separators) or 7-digit (xxx-xxxx)
const PHONE_NUMBER_10 = new RegExp(
  `(?:\\s+|^)(?:\\+?1[-.\\s]?)?(?:\\(\\d{3}\\)|\\d{3})[-.\\s]\\d{3}[-.\\s]\\d{4}\\b(?:\\s+(?:${US_STATES})\\s*$)?`,
  'gi',
);
const PHONE_NUMBER_7 = /(?:\s+|^)\d{3}[-.]\d{4}\b/g;

// Trailing subdomain/URL noise (e.g. "HELP.UBER.COM", "AMZN.COM/BILL") when preceded by merchant text
const TRAILING_URL_TOKEN =
  /\s+(?:https?:\/\/)?(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+\.(?:com|net|org|io|co|us)(?:\/\S*)?\s*$/i;

// TLD + optional path on a domain-named merchant (e.g. "NETFLIX.COM", "APPLE.COM/BILL")
const DOMAIN_TLD_AND_PATH =
  /\.(?:com|net|org|io|co)(?:\/\S*)?(?=\s|$)/gi;

// Store keyword + number + CITY ST (e.g. "STORE 12345 SEATTLE WA", "#4471 SEATTLE WA", "0042 PORTLAND OR")
const STORE_AND_CITY_STATE_TAIL = new RegExp(
  `\\s+(?:(?:STORE|STR|LOC|UNIT|NO\\.?)\\s*)?(?:#\\d+|\\d{3,})\\s+[A-Z][A-Z.'-]*(?:\\s+[A-Z][A-Z.'-]*)?\\s+(?:${US_STATES})\\s*$`,
  'i',
);

// Comma + CITY ST (e.g. ", SEATTLE WA", ", SAN FRANCISCO CA")
const COMMA_CITY_STATE_TAIL = new RegExp(
  `,\\s*[A-Z][A-Z.'-]*(?:\\s+[A-Z][A-Z.'-]*)?\\s+(?:${US_STATES})\\s*$`,
  'i',
);

// Two-word known-prefix CITY ST without comma/store delimiter (e.g. "SAN FRANCISCO CA")
const TWO_WORD_CITY_STATE_TAIL = new RegExp(
  `\\s+(?:${TWO_WORD_CITY_PREFIXES})\\s+[A-Z][A-Z.'-]*\\s+(?:${US_STATES_NO_CO})\\s*$`,
  'i',
);

// Single-word CITY ST without comma/store delimiter (e.g. "SEATTLE WA")
// `CO` is excluded here: undelimited, it is far more often "Company" than Colorado
// ("PORTLAND ELECTRIC CO"); Colorado still strips after a comma or store number.
const ONE_WORD_CITY_STATE_TAIL = new RegExp(
  `\\s+[A-Z][A-Z.'-]{2,}\\s+(?:${US_STATES_NO_CO})\\s*$`,
  'i',
);

// Trailing store numbers, labeled store codes ("STORE 12345", "F12345"), and long digit runs
const TRAILING_STORE_OR_DIGITS =
  /(?:,\s*|\s+)(?:(?:STORE|STR|LOC|UNIT|NO\.?)\s*#?\d+|#\d+|[A-Z]-?\d{3,}|\d{3,})\s*$/i;

// Store number followed by a lone city word whose state was truncated off (e.g. "0098 PORTLAND", "57446 TACOMA")
const STORE_NUMBER_AND_BARE_CITY_TAIL = /\s+(?:#\d+|\d{4,})\s+[A-Z][A-Z.'-]{2,}\s*$/i;

// Inline store numbers like "#4471" (including attached "BP#8372648") or long digit runs (5+ digits)
const INLINE_STORE_NUMBER = /\s*#\d+\b/g;
const INLINE_LONG_DIGITS = /\s+\d{5,}\b/g;

// Trailing corporate entity suffixes (optional leading comma)
const CORPORATE_SUFFIX_TAIL =
  /(?:,\s*|\s+)(?:INC\.?|LLC\.?|L\.L\.C\.?|CORP\.?|CORPORATION|LTD\.?|LIMITED|LP|LLP|PLC)\.?$/i;

// Trailing billing / autopay / online-portal noise
const BILLING_TAIL =
  /\s+(?:AUTOPAY|AUTO-PAY|AUTO\s+PAY|MONTHLY|RECURRING|BILL\s*PAY|BILLPAY|WEB\s+PMT|ONLINE\s+PMT|WEB\s+ONLINE|EPAY)$/i;

// Detached possessive "S" left when banks strip apostrophes ("TRADER JOE S" -> "TRADER JOES")
const DETACHED_POSSESSIVE_S = /\b([A-Z]{2,})\s+S(?=\s|$)/gi;

// Well-known real-world merchant descriptor aliases -> canonical lowercase key
const MERCHANT_ALIASES: ReadonlyMap<string, string> = new Map([
  ['amzn', 'amazon'],
  ['amzn mktp', 'amazon'],
  ['amzn mktp us', 'amazon'],
  ['amzn digital', 'amazon'],
  ['amazon mktpl', 'amazon'],
  ['amazon mktp', 'amazon'],
  ['amazon mktp us', 'amazon'],
  ['amazon marketplace', 'amazon'],
  ['amazon retail', 'amazon'],
  ['wholefds', 'whole foods'],
  ['wholefds mkt', 'whole foods'],
  ['whole foods mkt', 'whole foods'],
  ['whole foods market', 'whole foods'],
  ['costco whse', 'costco'],
  ['costco wholesale', 'costco'],
  ['wm supercenter', 'walmart'],
  ['wal-mart', 'walmart'],
  ['wal mart', 'walmart'],
  ['comcast cable comm', 'comcast'],
  ['comcast cable', 'comcast'],
]);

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
      // Preserve punctuation boundaries such as hyphens ("Non-Network", "T-Mobile")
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
 * `GOOGLE *`, `POS DEBIT`), `*<ref>` descriptor tails, phone numbers, URLs/domains,
 * store numbers, trailing `CITY ST`, apostrophes/quotes (joining detached `" S"`),
 * corporate suffixes (`INC`, `LLC`, `CORP`), and billing tails (`AUTOPAY`, `WEB ONLINE`),
 * then resolves common real-world descriptor aliases (`AMZN Mktp US` -> `amazon`,
 * `WHOLEFDS MKT` -> `whole foods`, `COSTCO WHSE` -> `costco`).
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

  // 1. Strip processor / rail prefixes iteratively (e.g. "POS DEBIT 1293 ...", "SQ *...")
  let prev = '';
  while (s !== prev) {
    prev = s;
    for (const re of PROCESSOR_PREFIXES) {
      const stripped = s.replace(re, '').trim();
      if (stripped.length > 0 && stripped !== s) {
        s = stripped;
        const afterRef = s.replace(LEADING_REF_NUMBER, '').trim();
        if (afterRef.length > 0) {
          s = afterRef;
        }
      }
    }
  }

  // 2. Preserve "UBER *EATS" before generic *<ref> suffix stripping
  if (UBER_EATS_STAR.test(s)) {
    s = s.replace(UBER_EATS_STAR, 'UBER EATS');
  }

  // 3. Strip trailing *<ref> descriptors (e.g. "AMZN Mktp US*2K3L", "UBER *TRIP ...", "DOORDASH*CHIPOTLE")
  s = stripIfNonEmpty(s, ASTERISK_REF_TAIL);

  // 4. Strip phone numbers and trailing URLs/domains
  s = stripIfNonEmpty(s, PHONE_NUMBER_10);
  s = stripIfNonEmpty(s, PHONE_NUMBER_7);
  s = stripIfNonEmpty(s, TRAILING_URL_TOKEN);

  // 5. Strip trailing CITY ST (preferring explicit delimiters: store# or comma first)
  if (STORE_AND_CITY_STATE_TAIL.test(s)) {
    s = stripIfNonEmpty(s, STORE_AND_CITY_STATE_TAIL);
  } else if (COMMA_CITY_STATE_TAIL.test(s)) {
    s = stripIfNonEmpty(s, COMMA_CITY_STATE_TAIL);
  } else if (TWO_WORD_CITY_STATE_TAIL.test(s)) {
    s = stripIfNonEmpty(s, TWO_WORD_CITY_STATE_TAIL);
  } else if (ONE_WORD_CITY_STATE_TAIL.test(s)) {
    s = stripIfNonEmpty(s, ONE_WORD_CITY_STATE_TAIL);
  }

  s = stripIfNonEmpty(s, STORE_NUMBER_AND_BARE_CITY_TAIL);

  // 6. Strip domain TLDs/paths on domain-named merchants (e.g. "NETFLIX.COM", "APPLE.COM/BILL")
  s = stripIfNonEmpty(s, DOMAIN_TLD_AND_PATH);

  // 7. Iteratively strip trailing store numbers, billing tails, and corporate suffixes
  prev = '';
  while (s !== prev) {
    prev = s;
    s = stripIfNonEmpty(s, TRAILING_STORE_OR_DIGITS);
    s = stripIfNonEmpty(s, BILLING_TAIL);
    s = stripIfNonEmpty(s, CORPORATE_SUFFIX_TAIL);
  }

  // 8. Strip remaining inline store numbers (#1234, BP#8372648) or long digit runs
  s = stripIfNonEmpty(s, INLINE_STORE_NUMBER);
  s = stripIfNonEmpty(s, INLINE_LONG_DIGITS);

  // 9. Join detached possessive "S" (e.g. "TRADER JOE S" -> "TRADER JOES")
  s = s.replace(DETACHED_POSSESSIVE_S, '$1S');

  // Clean trailing punctuation artifacts while keeping internal "," / "&"
  s = collapseSpaces(s).replace(/[\s,;-]+$/, '').trim();

  let merchantKey = s.toLowerCase();
  const aliased = MERCHANT_ALIASES.get(merchantKey);
  if (aliased !== undefined) {
    merchantKey = aliased;
  }

  const merchant = toDisplayName(merchantKey);
  return { merchantKey, merchant };
}
