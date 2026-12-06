/** Typed parse failure; carries the offending raw value and its location when known. */
export class ParseError extends Error {
  readonly raw: string | undefined;
  readonly where: string | undefined;

  constructor(message: string, raw?: string, where?: string) {
    super(message);
    this.name = 'ParseError';
    this.raw = raw;
    this.where = where;
  }
}

const AMOUNT_BODY = /^(\d{1,3}(?:,\d{3})+|\d+)?(?:\.(\d{1,2}))?$/;

/**
 * Parses a decimal monetary string into exact signed integer cents using pure string/integer math.
 *
 * Accepted grammar (no locale guessing, no rounding):
 *   [sign | parentheses] digits-with-optional-thousands-commas [ "." 1-2 decimals ]
 * where sign is a single leading `+` or `-`, parentheses mean negative (`(12.34)`), and the two
 * are mutually exclusive. A single leading `$` after the sign is tolerated. Anything else
 * (decimal commas, misplaced thousands commas, 3+ decimals, ...) throws ParseError naming the
 * raw value and `where` (e.g. "row 3" / "line 41").
 */
export function parseAmountToCents(raw: string, where?: string): number {
  const fail = (why: string): never => {
    throw new ParseError(
      `Invalid monetary amount "${raw}"${where ? ` at ${where}` : ''}: ${why}`,
      raw,
      where
    );
  };

  let s = raw.trim();
  if (s === '') fail('empty amount');

  let negative = false;
  let hasParens = false;
  if (s.startsWith('(') || s.endsWith(')')) {
    if (!(s.startsWith('(') && s.endsWith(')'))) fail('unbalanced parentheses');
    hasParens = true;
    negative = true;
    s = s.slice(1, -1).trim();
  }

  if (s.startsWith('-') || s.startsWith('+')) {
    if (hasParens) fail('parentheses combined with a sign');
    negative = s.startsWith('-');
    s = s.slice(1).trim();
  }
  if (s.startsWith('$')) s = s.slice(1).trim();

  const m = AMOUNT_BODY.exec(s);
  if (!m || s === '' || s === '.') {
    fail(/\.\d{3,}/.test(s) ? 'more than 2 decimal places' : 'unrecognized number format');
  }
  const whole = (m![1] ?? '').replace(/,/g, '') || '0';
  const frac = ((m![2] ?? '') + '00').slice(0, 2);
  if (m![1] === undefined && m![2] === undefined) fail('no digits');

  const magnitude = Number.parseInt(whole, 10) * 100 + Number.parseInt(frac, 10);
  if (!Number.isSafeInteger(magnitude)) fail('exceeds safe integer range');

  return magnitude === 0 ? 0 : negative ? -magnitude : magnitude;
}

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function daysInMonth(year: number, month: number): number {
  switch (month) {
    case 1:
    case 3:
    case 5:
    case 7:
    case 8:
    case 10:
    case 12:
      return 31;
    case 4:
    case 6:
    case 9:
    case 11:
      return 30;
    case 2:
      return isLeapYear(year) ? 29 : 28;
    default:
      return 0;
  }
}

export function formatValidIsoDate(
  year: number,
  month: number,
  day: number,
  rawForError: string
): string {
  if (
    !Number.isInteger(year) ||
    year < 1900 ||
    year > 2200 ||
    !Number.isInteger(month) ||
    month < 1 ||
    month > 12
  ) {
    throw new Error(`Invalid calendar date: "${rawForError}"`);
  }
  const maxDay = daysInMonth(year, month);
  if (!Number.isInteger(day) || day < 1 || day > maxDay) {
    throw new Error(`Invalid calendar date: "${rawForError}"`);
  }
  const yyyy = String(year).padStart(4, '0');
  const mm = String(month).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}
