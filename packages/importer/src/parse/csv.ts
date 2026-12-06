import type {
  BalanceSnapshot,
  CsvProfile,
  ParsedStatement,
  ParseStatementResult,
  RawTxn,
} from '../types.js';
import { decodeInput } from './decode.js';
import { parseAmountToCents } from './money.js';
import {
  buildMappingProposal,
  isBlankRow,
  matchCsvProfile,
  parseCsvDate,
} from './profiles.js';

/**
 * RFC 4180 CSV parser supporting double-quoted fields, escaped quotes (""),
 * embedded commas and newlines, CRLF/LF/CR line endings, and leading UTF-8 BOM.
 */
export function parseCsvRows(input: string | Uint8Array): string[][] {
  const text = decodeInput(input);
  const len = text.length;
  if (len === 0) {
    return [];
  }

  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  let cellStarted = false;
  let i = 0;

  while (i < len) {
    const ch = text[i]!;

    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < len && text[i + 1] === '"') {
          cell += '"';
          i += 2;
        } else {
          inQuotes = false;
          i += 1;
        }
      } else {
        cell += ch;
        i += 1;
      }
      continue;
    }

    if (ch === '"' && !cellStarted) {
      inQuotes = true;
      cellStarted = true;
      i += 1;
      continue;
    }

    if (ch === ',') {
      row.push(cell);
      cell = '';
      cellStarted = false;
      i += 1;
      continue;
    }

    if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && i + 1 < len && text[i + 1] === '\n') {
        i += 2;
      } else {
        i += 1;
      }
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      cellStarted = false;
      continue;
    }

    cell += ch;
    cellStarted = true;
    i += 1;
  }

  if (inQuotes) {
    throw new Error('Malformed CSV: unclosed quoted field');
  }

  if (cellStarted || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }

  return rows;
}

export interface ParseCsvOptions {
  accountId?: string;
  profiles?: readonly CsvProfile[];
}

export function parseCsv(
  input: string | Uint8Array,
  options: ParseCsvOptions = {}
): ParseStatementResult {
  const rows = parseCsvRows(input);
  if (rows.length === 0 || rows.every((r) => isBlankRow(r))) {
    throw new Error('Invalid CSV input: file is empty');
  }

  const profile = matchCsvProfile(rows, options.profiles ?? []);
  if (!profile) {
    return {
      kind: 'needs-mapping',
      proposal: buildMappingProposal(rows),
    };
  }

  const accountId = options.accountId ?? '';
  const isBuiltin = profile.id.startsWith('builtin-');
  const rawDataRows = rows
    .slice(profile.skipRows + 1)
    .filter((r) => !isBlankRow(r));

  const txns: RawTxn[] = [];
  const rowBalances: BalanceSnapshot[] = [];
  /** Row amount paired with each rowBalances entry (same index), for deriving the opening balance. */
  const rowBalanceAmounts: number[] = [];

  for (let idx = 0; idx < rawDataRows.length; idx++) {
    const r = rawDataRows[idx]!;
    const dateCell = r[profile.columns.date] ?? '';
    const date = parseCsvDate(dateCell, profile.dateFormat, isBuiltin);
    const payee = (r[profile.columns.description] ?? '').trim();
    const memo =
      profile.columns.memo !== undefined
        ? (r[profile.columns.memo] ?? '').trim()
        : '';

    let amountCents: number;
    if (profile.columns.amount !== undefined) {
      const amtRaw = r[profile.columns.amount] ?? '';
      amountCents = parseAmountToCents(amtRaw, `row ${idx + 1}`);
    } else {
      const debitRaw = (r[profile.columns.debit] ?? '').trim();
      const creditRaw = (r[profile.columns.credit] ?? '').trim();
      if (debitRaw === '' && creditRaw === '') {
        throw new Error(
          `CSV row #${idx + 1} has empty debit and credit columns`
        );
      }
      const debitMag =
        debitRaw !== '' ? Math.abs(parseAmountToCents(debitRaw, `row ${idx + 1}`)) : 0;
      const creditMag =
        creditRaw !== '' ? Math.abs(parseAmountToCents(creditRaw, `row ${idx + 1}`)) : 0;
      amountCents = creditMag - debitMag;
    }

    if (profile.invert) {
      amountCents = -amountCents;
    }
    if (amountCents === 0) {
      amountCents = 0;
    }

    txns.push({
      accountId,
      date,
      amountCents,
      payee,
      memo,
    });

    if (profile.columns.balance !== undefined) {
      const balRaw = (r[profile.columns.balance] ?? '').trim();
      if (balRaw !== '') {
        let balCents = parseAmountToCents(balRaw, `row ${idx + 1}`);
        if (profile.invert) {
          balCents = -balCents;
        }
        if (balCents === 0) {
          balCents = 0;
        }
        rowBalances.push({ amountCents: balCents, date });
        rowBalanceAmounts.push(amountCents);
      }
    }
  }

  let periodStart: string | undefined;
  let periodEnd: string | undefined;
  for (const t of txns) {
    if (periodStart === undefined || t.date < periodStart) {
      periodStart = t.date;
    }
    if (periodEnd === undefined || t.date > periodEnd) {
      periodEnd = t.date;
    }
  }

  let closingBalance: BalanceSnapshot | undefined;
  let openingBalance: BalanceSnapshot | undefined;
  if (rowBalances.length > 0) {
    const first = rowBalances[0]!;
    const last = rowBalances[rowBalances.length - 1]!;
    const newestFirst = first.date > last.date;
    closingBalance = newestFirst ? first : last;
    // Opening = balance before the chronologically first row = its running balance − its amount.
    const earliestIdx = newestFirst ? rowBalances.length - 1 : 0;
    const earliest = rowBalances[earliestIdx]!;
    const openingCents = earliest.amountCents - rowBalanceAmounts[earliestIdx]!;
    openingBalance = { amountCents: openingCents === 0 ? 0 : openingCents, date: earliest.date };
  }

  const statement: ParsedStatement = {
    format: 'csv',
    accountId,
    txns,
    rowsSeen: rawDataRows.length,
  };

  if (periodStart !== undefined) {
    statement.periodStart = periodStart;
  }
  if (periodEnd !== undefined) {
    statement.periodEnd = periodEnd;
  }
  if (closingBalance !== undefined) {
    statement.closingBalance = closingBalance;
  }
  if (openingBalance !== undefined) {
    statement.openingBalance = openingBalance;
  }

  return {
    kind: 'parsed',
    statements: [statement],
  };
}
