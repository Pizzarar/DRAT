/**
 * Parses a decimal monetary string into exact signed integer cents using pure string/integer math.
 * Supports leading +/-, accounting parentheses `(12.34)`, currency symbols (`$`, `USD`, etc.),
 * thousands separators in CSV mode (`1,234.56`), and OFX comma decimals (`-42,50`).
 */
export function parseAmountToCents(
  raw: string,
  mode: 'ofx' | 'csv' = 'csv'
): number {
  let s = raw.trim();
  if (s === '') {
    throw new Error('Invalid empty monetary amount');
  }

  let sign = 1;

  // Accounting parentheses: (12.34) or ($12.34)
  if (s.startsWith('(') && s.endsWith(')')) {
    sign = -1;
    s = s.slice(1, -1).trim();
  }

  // Strip common currency prefixes/codes and spaces
  s = s.replace(/^(?:USD|CAD|EUR|GBP|AUD|\$|€|£)\s*/i, '').trim();

  // Leading or trailing +/- sign
  if (s.startsWith('-')) {
    sign *= -1;
    s = s.slice(1).trim();
  } else if (s.startsWith('+')) {
    s = s.slice(1).trim();
  } else if (s.endsWith('-')) {
    sign *= -1;
    s = s.slice(0, -1).trim();
  } else if (s.endsWith('+')) {
    s = s.slice(0, -1).trim();
  }

  // Strip currency symbol if it appeared after the sign, e.g. "-$42.50"
  s = s.replace(/^(?:USD|CAD|EUR|GBP|AUD|\$|€|£)\s*/i, '').trim();

  if (s === '') {
    throw new Error(`Invalid monetary amount: "${raw}"`);
  }

  // Handle commas:
  // - If '.' is present, commas are thousands separators ("1,234.56" -> "1234.56")
  // - If no '.' is present:
  //   - In OFX mode, a single comma with 1-2 trailing digits is a decimal separator ("42,50" -> "42.50")
  //   - In CSV mode, commas matching thousands grouping ("1,234" or "1,234,567") are stripped
  if (s.includes('.')) {
    s = s.replace(/,/g, '');
  } else if (s.includes(',')) {
    if (mode === 'ofx' && /^\d*,\d{1,2}$/.test(s)) {
      s = s.replace(',', '.');
    } else if (/^\d{1,3}(?:,\d{3})+$/.test(s)) {
      s = s.replace(/,/g, '');
    } else {
      throw new Error(`Ambiguous or invalid comma in monetary amount: "${raw}"`);
    }
  }

  const match = /^(\d*)(?:\.(\d*))?$/.exec(s);
  if (!match || (match[1] === '' && (!match[2] || match[2] === ''))) {
    throw new Error(`Invalid monetary amount: "${raw}"`);
  }

  const wholePart = match[1] || '0';
  const fracRaw = match[2] || '';

  const paddedFrac = (fracRaw + '00').slice(0, 2);
  const extraFrac = fracRaw.slice(2);

  const wholeInt = Number.parseInt(wholePart, 10);
  const fracInt = Number.parseInt(paddedFrac, 10);

  let magnitude = wholeInt * 100 + fracInt;
  if (extraFrac.length > 0 && extraFrac[0]! >= '5') {
    magnitude += 1;
  }

  if (!Number.isSafeInteger(magnitude)) {
    throw new Error(`Monetary amount exceeds safe integer range: "${raw}"`);
  }

  if (magnitude === 0) {
    return 0;
  }
  return sign * magnitude;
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
