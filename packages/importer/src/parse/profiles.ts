import type {
  ColumnGuess,
  ConfirmProposalEdits,
  CsvColumns,
  CsvDateFormat,
  CsvField,
  CsvProfile,
  MappingProposal,
  MappingSampleRow,
} from '../types.js';
import { formatValidIsoDate, parseAmountToCents } from './money.js';

export const BUILTIN_CSV_PROFILES: readonly CsvProfile[] = [
  {
    id: 'builtin-date-desc-amount',
    name: 'Generic (Date, Description, Amount)',
    headerSignature: 'date,desc,amount',
    dateFormat: 'YYYY-MM-DD',
    skipRows: 0,
    columns: { date: 0, description: 1, amount: 2 },
    invert: false,
  },
  {
    id: 'builtin-date-desc-debit-credit',
    name: 'Generic (Date, Description, Debit, Credit)',
    headerSignature: 'date,desc,debit,credit',
    dateFormat: 'YYYY-MM-DD',
    skipRows: 0,
    columns: { date: 0, description: 1, debit: 2, credit: 3 },
    invert: false,
  },
];

const BUILTIN_CELL_SYNONYMS: Record<string, string> = {
  date: 'date',
  'posted date': 'date',
  'post date': 'date',
  'posting date': 'date',
  desc: 'desc',
  description: 'desc',
  narrative: 'desc',
  narration: 'desc',
  memo: 'memo_or_desc',
  amount: 'amount',
  amt: 'amount',
  debit: 'debit',
  debits: 'debit',
  withdrawal: 'debit',
  withdrawals: 'debit',
  credit: 'credit',
  credits: 'credit',
  deposit: 'credit',
  deposits: 'credit',
  balance: 'balance',
  'running balance': 'balance',
  'ledger balance': 'balance',
};

export function normalizeHeaderCell(cell: string): string {
  return cell
    .trim()
    .toLowerCase()
    .replace(/[,]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function computeHeaderSignature(headers: readonly string[]): string {
  return headers.map(normalizeHeaderCell).join(',');
}

function classifyBuiltinTokens(headers: readonly string[]): string[] {
  const rawTokens = headers.map((cell) => {
    const cleaned = normalizeHeaderCell(cell)
      .replace(/[_.\-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return BUILTIN_CELL_SYNONYMS[cleaned] ?? cleaned;
  });
  const hasExplicitDesc = rawTokens.includes('desc');
  return rawTokens.map((t) => {
    if (t === 'memo_or_desc') {
      return hasExplicitDesc ? 'memo' : 'desc';
    }
    return t;
  });
}

export function computeCanonicalBuiltinSignature(
  headers: readonly string[]
): string {
  return classifyBuiltinTokens(headers).join(',');
}

export function isBlankRow(row: readonly string[]): boolean {
  return row.length === 0 || row.every((cell) => cell.trim() === '');
}

const KNOWN_BUILTIN_ROLES = new Set([
  'date',
  'desc',
  'amount',
  'debit',
  'credit',
  'memo',
  'balance',
]);

/**
 * Matches a parsed CSV row matrix against caller-supplied profiles first, then built-in profiles.
 */
export function matchCsvProfile(
  rows: readonly string[][],
  userProfiles: readonly CsvProfile[] = []
): CsvProfile | null {
  // 1. User-supplied profiles take precedence (supports custom skipRows, dateFormat, invert)
  for (const profile of userProfiles) {
    if (profile.skipRows < 0 || profile.skipRows >= rows.length) continue;
    const headerRow = rows[profile.skipRows];
    if (!headerRow || isBlankRow(headerRow)) continue;
    const sig = computeHeaderSignature(headerRow);
    if (sig === profile.headerSignature) {
      return profile;
    }
  }

  // 2. Built-in profiles (only match row 0 canonical date,desc,amount or date,desc,debit,credit + optional memo/balance)
  const firstRow = rows[0];
  if (!firstRow || isBlankRow(firstRow)) {
    return null;
  }
  const roles = classifyBuiltinTokens(firstRow);
  const roleToIndex = new Map<string, number>();
  for (let i = 0; i < roles.length; i++) {
    const r = roles[i]!;
    if (!KNOWN_BUILTIN_ROLES.has(r) || roleToIndex.has(r)) {
      return null;
    }
    roleToIndex.set(r, i);
  }

  const dateIdx = roleToIndex.get('date');
  const descIdx = roleToIndex.get('desc');
  const amtIdx = roleToIndex.get('amount');
  const debitIdx = roleToIndex.get('debit');
  const creditIdx = roleToIndex.get('credit');
  const memoIdx = roleToIndex.get('memo');
  const balIdx = roleToIndex.get('balance');

  if (dateIdx === undefined || descIdx === undefined) {
    return null;
  }

  if (amtIdx !== undefined && debitIdx === undefined && creditIdx === undefined) {
    const columns: CsvColumns = {
      date: dateIdx,
      description: descIdx,
      amount: amtIdx,
    };
    if (memoIdx !== undefined) columns.memo = memoIdx;
    if (balIdx !== undefined) columns.balance = balIdx;
    return {
      ...BUILTIN_CSV_PROFILES[0]!,
      columns,
    };
  }

  if (debitIdx !== undefined && creditIdx !== undefined && amtIdx === undefined) {
    const columns: CsvColumns = {
      date: dateIdx,
      description: descIdx,
      debit: debitIdx,
      credit: creditIdx,
    };
    if (memoIdx !== undefined) columns.memo = memoIdx;
    if (balIdx !== undefined) columns.balance = balIdx;
    return {
      ...BUILTIN_CSV_PROFILES[1]!,
      columns,
    };
  }

  return null;
}

function expandTwoDigitYear(yy: number): number {
  return yy < 70 ? 2000 + yy : 1900 + yy;
}

export function parseCsvDate(
  raw: string,
  dateFormat: CsvDateFormat,
  allowUnambiguousFallback = false
): string {
  const s = raw.trim();
  if (s === '') {
    throw new Error('Empty CSV date value');
  }

  const tryFormat = (fmt: CsvDateFormat): string | null => {
    if (fmt === 'YYYY-MM-DD') {
      const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
      if (!m) return null;
      return formatValidIsoDate(
        Number.parseInt(m[1]!, 10),
        Number.parseInt(m[2]!, 10),
        Number.parseInt(m[3]!, 10),
        raw
      );
    }
    if (fmt === 'MM/DD/YYYY') {
      const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
      if (!m) return null;
      return formatValidIsoDate(
        Number.parseInt(m[3]!, 10),
        Number.parseInt(m[1]!, 10),
        Number.parseInt(m[2]!, 10),
        raw
      );
    }
    if (fmt === 'DD/MM/YYYY') {
      const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
      if (!m) return null;
      return formatValidIsoDate(
        Number.parseInt(m[3]!, 10),
        Number.parseInt(m[2]!, 10),
        Number.parseInt(m[1]!, 10),
        raw
      );
    }
    if (fmt === 'M/D/YY') {
      const m = /^(\d{1,2})\/(\d{1,2})\/(\d{2})$/.exec(s);
      if (!m) return null;
      return formatValidIsoDate(
        expandTwoDigitYear(Number.parseInt(m[3]!, 10)),
        Number.parseInt(m[1]!, 10),
        Number.parseInt(m[2]!, 10),
        raw
      );
    }
    return null;
  };

  const primary = tryFormat(dateFormat);
  if (primary !== null) return primary;

  if (allowUnambiguousFallback && dateFormat !== 'DD/MM/YYYY') {
    for (const fallback of [
      'YYYY-MM-DD',
      'MM/DD/YYYY',
      'M/D/YY',
    ] as CsvDateFormat[]) {
      if (fallback === dateFormat) continue;
      try {
        const res = tryFormat(fallback);
        if (res !== null) return res;
      } catch {
        // try next
      }
    }
  }

  throw new Error(
    `Invalid CSV date "${raw}" for expected format ${dateFormat}`
  );
}

function looksLikeAnyDate(s: string): boolean {
  const trimmed = s.trim();
  if (/^\d{4}-\d{1,2}-\d{1,2}$/.test(trimmed)) return true;
  if (/^\d{1,2}\/\d{1,2}\/\d{2,4}$/.test(trimmed)) return true;
  return false;
}

function looksLikeMoney(s: string): boolean {
  const trimmed = s.trim();
  if (trimmed === '') return false;
  try {
    parseAmountToCents(trimmed, 'csv');
    return true;
  } catch {
    return false;
  }
}

function detectSkipRows(rows: readonly string[][]): number {
  const limit = Math.min(rows.length, 10);
  // Find dominant column count among non-blank rows
  const counts = new Map<number, number>();
  for (let i = 0; i < Math.min(rows.length, 25); i++) {
    const r = rows[i]!;
    if (isBlankRow(r)) continue;
    counts.set(r.length, (counts.get(r.length) ?? 0) + 1);
  }
  let dominantCols = 0;
  let bestFreq = 0;
  for (const [cols, freq] of counts) {
    if (cols >= 2 && freq > bestFreq) {
      dominantCols = cols;
      bestFreq = freq;
    }
  }

  for (let i = 0; i < limit; i++) {
    const r = rows[i]!;
    if (isBlankRow(r)) continue;
    if (dominantCols >= 3 && r.length < dominantCols) continue;
    // Header rows typically do not contain raw date values
    const hasDateLiteral = r.some((c) => looksLikeAnyDate(c));
    if (!hasDateLiteral) {
      return i;
    }
  }
  return 0;
}

function detectDateFormatFromSamples(values: readonly string[]): CsvDateFormat {
  const nonEmpty = values.map((v) => v.trim()).filter((v) => v !== '');
  if (nonEmpty.length === 0) return 'YYYY-MM-DD';

  if (nonEmpty.every((v) => /^\d{4}-\d{1,2}-\d{1,2}$/.test(v))) {
    return 'YYYY-MM-DD';
  }
  if (nonEmpty.every((v) => /^\d{1,2}\/\d{1,2}\/\d{2}$/.test(v))) {
    return 'M/D/YY';
  }
  const slash4 = nonEmpty.filter((v) => /^\d{1,2}\/\d{1,2}\/\d{4}$/.test(v));
  if (slash4.length > 0) {
    let mustBeDayFirst = false;
    let mustBeMonthFirst = false;
    for (const v of slash4) {
      const parts = v.split('/');
      const a = Number.parseInt(parts[0]!, 10);
      const b = Number.parseInt(parts[1]!, 10);
      if (a > 12 && b <= 12) mustBeDayFirst = true;
      if (b > 12 && a <= 12) mustBeMonthFirst = true;
    }
    if (mustBeDayFirst && !mustBeMonthFirst) {
      return 'DD/MM/YYYY';
    }
    return 'MM/DD/YYYY';
  }

  return 'YYYY-MM-DD';
}

function roundConfidence(n: number): number {
  return Math.max(0, Math.min(1, Math.round(n * 100) / 100));
}

/**
 * Generates a MappingProposal for an unrecognized CSV header row.
 */
export function buildMappingProposal(rows: readonly string[][]): MappingProposal {
  const skipRows = detectSkipRows(rows);
  const headers = (rows[skipRows] ?? []).map((h) => h.trim());
  const headerSignature = computeHeaderSignature(headers);
  const dataRows = rows
    .slice(skipRows + 1)
    .filter((r) => !isBlankRow(r));
  const sampleSlice = dataRows.slice(0, 20);

  const colCount = headers.length;

  const scoreByField: Record<CsvField, number[]> = {
    date: new Array<number>(colCount).fill(0),
    description: new Array<number>(colCount).fill(0),
    amount: new Array<number>(colCount).fill(0),
    debit: new Array<number>(colCount).fill(0),
    credit: new Array<number>(colCount).fill(0),
    memo: new Array<number>(colCount).fill(0),
    balance: new Array<number>(colCount).fill(0),
  };

  for (let col = 0; col < colCount; col++) {
    const h = normalizeHeaderCell(headers[col] ?? '')
      .replace(/[_.\-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    const colVals = sampleSlice.map((r) => (r[col] ?? '').trim());
    const nonEmpty = colVals.filter((v) => v !== '');
    const dateRatio =
      nonEmpty.length > 0
        ? nonEmpty.filter((v) => looksLikeAnyDate(v)).length / nonEmpty.length
        : 0;
    const moneyRatio =
      nonEmpty.length > 0
        ? nonEmpty.filter((v) => looksLikeMoney(v)).length / nonEmpty.length
        : 0;
    const textRatio =
      nonEmpty.length > 0
        ? nonEmpty.filter((v) => !looksLikeAnyDate(v) && !looksLikeMoney(v))
            .length / nonEmpty.length
        : 0;

    // Date scoring
    let dateScore = 0;
    if (h === 'date' || h === 'posted date' || h === 'post date' || h === 'posting date') {
      dateScore += 0.7;
    } else if (h.includes('date') || h === 'posted' || h === 'booked') {
      dateScore += 0.62;
    }
    if (dateRatio >= 0.8) dateScore += 0.3;
    else if (dateRatio > 0) dateScore += 0.15 * dateRatio;
    scoreByField.date[col] = roundConfidence(dateScore);

    // Balance scoring (before generic amount)
    let balScore = 0;
    if (h === 'balance' || h.includes('balance')) {
      balScore += 0.72;
      if (moneyRatio >= 0.8) balScore += 0.23;
    }
    scoreByField.balance[col] = roundConfidence(balScore);

    // Debit & Credit scoring
    let debitScore = 0;
    if (
      h === 'debit' ||
      h === 'debits' ||
      h.includes('withdrawal') ||
      h === 'outflow' ||
      h === 'money out'
    ) {
      debitScore += 0.72;
      if (moneyRatio >= 0.5) debitScore += 0.23;
    }
    scoreByField.debit[col] = roundConfidence(debitScore);

    let creditScore = 0;
    if (
      h === 'credit' ||
      h === 'credits' ||
      h.includes('deposit') ||
      h === 'inflow' ||
      h === 'money in'
    ) {
      creditScore += 0.72;
      if (moneyRatio >= 0.5) creditScore += 0.23;
    }
    scoreByField.credit[col] = roundConfidence(creditScore);

    // Single Amount scoring
    let amtScore = 0;
    if (!h.includes('balance') && debitScore === 0 && creditScore === 0) {
      if (
        h === 'amount' ||
        h === 'amt' ||
        h.startsWith('amount ') ||
        h.includes('charge') ||
        h.includes('billed') ||
        h === 'total' ||
        h.startsWith('total ') ||
        h === 'value' ||
        h === 'usd'
      ) {
        amtScore += 0.68;
      }
      if (moneyRatio >= 0.8 && dateRatio === 0) {
        amtScore += amtScore > 0 ? 0.27 : 0.55;
      }
    }
    scoreByField.amount[col] = roundConfidence(amtScore);

    // Description scoring
    let descScore = 0;
    if (
      h === 'description' ||
      h === 'desc' ||
      h === 'payee' ||
      h === 'payee name' ||
      h === 'merchant' ||
      h === 'merchant name' ||
      h === 'vendor' ||
      h === 'narrative' ||
      h === 'details' ||
      h === 'name'
    ) {
      descScore += 0.7;
    } else if (
      h.includes('merchant') ||
      h.includes('payee') ||
      h.includes('description')
    ) {
      descScore += 0.62;
    }
    if (textRatio >= 0.6 && dateRatio === 0 && moneyRatio < 0.2) {
      descScore += descScore > 0 ? 0.25 : 0.45;
    }
    scoreByField.description[col] = roundConfidence(descScore);

    // Memo scoring
    let memoScore = 0;
    if (
      h === 'memo' ||
      h === 'note' ||
      h === 'notes' ||
      h === 'ref' ||
      h === 'reference' ||
      h === 'comment'
    ) {
      memoScore += 0.72;
      if (dateRatio === 0 && moneyRatio < 0.3) memoScore += 0.18;
    }
    scoreByField.memo[col] = roundConfidence(memoScore);
  }

  const usedCols = new Set<number>();
  const columns: Partial<Record<CsvField, number>> = {};
  const confidence: Record<CsvField, number> = {
    date: 0,
    description: 0,
    amount: 0,
    debit: 0,
    credit: 0,
    memo: 0,
    balance: 0,
  };
  const guesses: Partial<Record<CsvField, ColumnGuess>> = {};

  const pickBest = (field: CsvField, minScore: number): void => {
    const scores = scoreByField[field];
    let bestCol = -1;
    let bestVal = minScore;
    for (let c = 0; c < colCount; c++) {
      if (usedCols.has(c)) continue;
      const val = scores[c] ?? 0;
      if (val >= bestVal && val > 0) {
        bestVal = val;
        bestCol = c;
      }
    }
    if (bestCol !== -1) {
      usedCols.add(bestCol);
      columns[field] = bestCol;
      confidence[field] = bestVal;
      guesses[field] = {
        columnIndex: bestCol,
        header: headers[bestCol] ?? '',
        confidence: bestVal,
      };
    }
  };

  pickBest('date', 0.4);
  pickBest('balance', 0.6);

  // Decide between debit+credit pair vs single amount
  const maxDebit = Math.max(0, ...scoreByField.debit);
  const maxCredit = Math.max(0, ...scoreByField.credit);
  if (maxDebit >= 0.6 && maxCredit >= 0.6) {
    pickBest('debit', 0.6);
    pickBest('credit', 0.6);
  } else {
    pickBest('amount', 0.45);
  }

  pickBest('description', 0.4);
  pickBest('memo', 0.6);

  // If no description was found but memo matched, promote memo to description
  if (columns.description === undefined && columns.memo !== undefined) {
    const memoIdx = columns.memo;
    const memoConf = confidence.memo;
    columns.description = memoIdx;
    confidence.description = memoConf;
    if (guesses.memo !== undefined) {
      guesses.description = guesses.memo;
    }
    delete columns.memo;
    confidence.memo = 0;
    delete guesses.memo;
  }

  const dateSampleVals =
    columns.date !== undefined
      ? sampleSlice.map((r) => r[columns.date!] ?? '')
      : [];
  const dateFormat = detectDateFormatFromSamples(dateSampleVals);

  const sampleRows: MappingSampleRow[] = dataRows.slice(0, 5).map((raw) => {
    const entry: MappingSampleRow = { raw: [...raw] };
    const parsed: NonNullable<MappingSampleRow['parsed']> = {};
    let hasAny = false;

    if (columns.date !== undefined && raw[columns.date] !== undefined) {
      try {
        parsed.date = parseCsvDate(raw[columns.date]!, dateFormat, true);
        hasAny = true;
      } catch {
        // omit unparseable preview date
      }
    }
    if (
      columns.description !== undefined &&
      raw[columns.description] !== undefined
    ) {
      parsed.description = raw[columns.description]!.trim();
      hasAny = true;
    }
    if (columns.amount !== undefined && raw[columns.amount] !== undefined) {
      try {
        const v = raw[columns.amount]!.trim();
        if (v !== '') {
          parsed.amountCents = parseAmountToCents(v, 'csv');
          hasAny = true;
        }
      } catch {
        // omit
      }
    } else if (
      columns.debit !== undefined &&
      columns.credit !== undefined
    ) {
      try {
        const dRaw = (raw[columns.debit] ?? '').trim();
        const cRaw = (raw[columns.credit] ?? '').trim();
        if (dRaw !== '' || cRaw !== '') {
          const d = dRaw !== '' ? Math.abs(parseAmountToCents(dRaw, 'csv')) : 0;
          const c = cRaw !== '' ? Math.abs(parseAmountToCents(cRaw, 'csv')) : 0;
          const net = c - d;
          parsed.amountCents = net === 0 ? 0 : net;
          hasAny = true;
        }
      } catch {
        // omit
      }
    }
    if (columns.memo !== undefined && raw[columns.memo] !== undefined) {
      const m = raw[columns.memo]!.trim();
      if (m !== '') {
        parsed.memo = m;
        hasAny = true;
      }
    }
    if (columns.balance !== undefined && raw[columns.balance] !== undefined) {
      try {
        const b = raw[columns.balance]!.trim();
        if (b !== '') {
          parsed.balanceCents = parseAmountToCents(b, 'csv');
          hasAny = true;
        }
      } catch {
        // omit
      }
    }

    if (hasAny) {
      entry.parsed = parsed;
    }
    return entry;
  });

  return {
    headers,
    headerSignature,
    skipRows,
    dateFormat,
    invert: false,
    columns,
    confidence,
    guesses,
    sampleRows,
    leadingRows: rows.slice(0, Math.min(rows.length, 12)).map((r) => [...r]),
  };
}

function slugifySignature(sig: string): string {
  const slug = sig
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return slug || 'custom';
}

function resolveColumnRef(
  ref: number | string,
  headers: readonly string[],
  field: CsvField
): number {
  if (typeof ref === 'number') {
    if (!Number.isInteger(ref) || ref < 0) {
      throw new Error(`Invalid column index ${ref} for field "${field}"`);
    }
    return ref;
  }
  const target = normalizeHeaderCell(ref);
  const idx = headers.findIndex((h) => normalizeHeaderCell(h) === target);
  if (idx === -1) {
    throw new Error(
      `Column header "${ref}" for field "${field}" not found in CSV headers [${headers.join(', ')}]`
    );
  }
  return idx;
}

/**
 * Converts a MappingProposal + optional user edits into a reusable CsvProfile.
 */
export function confirmProposal(
  proposal: MappingProposal,
  edits: ConfirmProposalEdits = {}
): CsvProfile {
  const skipRows = edits.skipRows ?? proposal.skipRows;
  let headers = proposal.headers;
  let headerSignature = proposal.headerSignature;

  if (
    edits.skipRows !== undefined &&
    edits.skipRows !== proposal.skipRows &&
    proposal.leadingRows &&
    proposal.leadingRows[skipRows]
  ) {
    headers = proposal.leadingRows[skipRows]!.map((h) => h.trim());
    headerSignature = computeHeaderSignature(headers);
  }

  const merged: Partial<Record<CsvField, number>> = { ...proposal.columns };

  if (edits.columns) {
    // If caller explicitly sets single `amount`, clear inherited debit/credit unless also edited
    if (
      edits.columns.amount !== undefined &&
      edits.columns.amount !== null &&
      edits.columns.debit === undefined &&
      edits.columns.credit === undefined
    ) {
      delete merged.debit;
      delete merged.credit;
    }
    // If caller explicitly sets `debit` or `credit`, clear inherited single `amount` unless also edited
    if (
      ((edits.columns.debit !== undefined && edits.columns.debit !== null) ||
        (edits.columns.credit !== undefined && edits.columns.credit !== null)) &&
      edits.columns.amount === undefined
    ) {
      delete merged.amount;
    }

    for (const field of [
      'date',
      'description',
      'amount',
      'debit',
      'credit',
      'memo',
      'balance',
    ] as CsvField[]) {
      if (field in edits.columns) {
        const val = edits.columns[field];
        if (val === null || val === undefined) {
          delete merged[field];
        } else {
          merged[field] = resolveColumnRef(val, headers, field);
        }
      }
    }
  }

  if (merged.date === undefined) {
    throw new Error('Confirmed CSV profile is missing required "date" column');
  }
  if (merged.description === undefined) {
    throw new Error(
      'Confirmed CSV profile is missing required "description" column'
    );
  }

  let columns: CsvColumns;
  if (merged.amount !== undefined) {
    columns = {
      date: merged.date,
      description: merged.description,
      amount: merged.amount,
    };
    if (merged.memo !== undefined) columns.memo = merged.memo;
    if (merged.balance !== undefined) columns.balance = merged.balance;
  } else if (merged.debit !== undefined && merged.credit !== undefined) {
    columns = {
      date: merged.date,
      description: merged.description,
      debit: merged.debit,
      credit: merged.credit,
    };
    if (merged.memo !== undefined) columns.memo = merged.memo;
    if (merged.balance !== undefined) columns.balance = merged.balance;
  } else {
    throw new Error(
      'Confirmed CSV profile must map either "amount" or both "debit" and "credit" columns'
    );
  }

  const dateFormat = edits.dateFormat ?? proposal.dateFormat;
  const invert = edits.invert ?? proposal.invert;
  const id = edits.id ?? `csv-${slugifySignature(headerSignature)}`;
  const name = edits.name ?? `Custom CSV (${headers.join(', ')})`;

  return {
    id,
    name,
    headerSignature,
    dateFormat,
    skipRows,
    columns,
    invert,
  };
}
