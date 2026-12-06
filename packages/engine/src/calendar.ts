/**
 * Pure calendar math on "YYYY-MM" months and "YYYY-MM-DD" dates.
 * Proleptic Gregorian, no time zones, no locale, no Date.now().
 */

/** "YYYY-MM" */
export type Month = string;
/** "YYYY-MM-DD" */
export type IsoDate = string;

const MONTH_RE = /^(\d{4})-(\d{2})$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export interface MonthParts {
  year: number;
  month: number; // 1..12
}

export function parseMonth(m: Month): MonthParts {
  const match = MONTH_RE.exec(m);
  if (!match) throw new RangeError(`invalid month "${m}" (want YYYY-MM)`);
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12) throw new RangeError(`invalid month "${m}"`);
  return { year, month };
}

export function formatMonth(p: MonthParts): Month {
  return `${String(p.year).padStart(4, "0")}-${String(p.month).padStart(2, "0")}`;
}

export function isValidMonth(m: string): boolean {
  try {
    parseMonth(m);
    return true;
  } catch {
    return false;
  }
}

/** Months since year 0 (monotonic index; difference of two indices = months between). */
export function monthIndex(m: Month): number {
  const { year, month } = parseMonth(m);
  return year * 12 + (month - 1);
}

export function monthFromIndex(i: number): Month {
  if (!Number.isSafeInteger(i) || i < 0) throw new RangeError(`invalid month index ${i}`);
  return formatMonth({ year: Math.floor(i / 12), month: (i % 12) + 1 });
}

export function addMonths(m: Month, n: number): Month {
  if (!Number.isSafeInteger(n)) throw new RangeError(`months to add must be an integer (got ${n})`);
  return monthFromIndex(monthIndex(m) + n);
}

/** Negative if a < b, 0 if equal, positive if a > b. */
export function compareMonths(a: Month, b: Month): number {
  return monthIndex(a) - monthIndex(b);
}

/** Number of months from a to b (b − a). */
export function monthsBetween(a: Month, b: Month): number {
  return monthIndex(b) - monthIndex(a);
}

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

const DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const;

export function daysInMonth(m: Month): number {
  const { year, month } = parseMonth(m);
  if (month === 2 && isLeapYear(year)) return 29;
  return DAYS[month - 1]!;
}

export interface DateParts {
  month: Month;
  day: number; // 1..daysInMonth
}

export function parseDate(d: IsoDate): DateParts {
  const match = DATE_RE.exec(d);
  if (!match) throw new RangeError(`invalid date "${d}" (want YYYY-MM-DD)`);
  const month = `${match[1]}-${match[2]}`;
  const day = Number(match[3]);
  if (day < 1 || day > daysInMonth(month)) throw new RangeError(`invalid date "${d}"`);
  return { month, day };
}
