// Published contract (for SI-ADAPT and @engine) — VERBATIM from PLAN_IMPORT_M1.md
export type Cadence = 'weekly' | 'biweekly' | 'monthly' | 'quarterly' | 'yearly';
export type SeriesKind = 'subscription' | 'bill' | 'income' | 'debt_payment';
export interface SeriesCharge { txnId: string; date: string; amountCents: number } // signed, neg = outflow
export interface RecurringSeries {
  id: string;                  // stable: hash(accountId, merchantKey, cadence)
  merchant: string;            // display name, normalized ("Netflix")
  merchantKey: string;         // normalized key used for matching ("netflix")
  accountId: string;
  cadence: Cadence;
  kind: SeriesKind;
  categoryId: string | null;
  charges: SeriesCharge[];     // ascending by date
  typicalAmountCents: number;  // median of charges
  nextExpectedDate: string;    // ISO
  confidence: number;          // 0..1
}

// Statement parsing & CSV mapping contracts

export type StatementFormat = 'ofx' | 'qfx' | 'csv';

export type AccountType =
  | 'checking'
  | 'savings'
  | 'credit_card'
  | 'money_market'
  | 'credit_line'
  | 'loan'
  | 'other';

export interface RawTxn {
  /** Optional UUIDv7 assigned by LedgerStore on persist; parsers stay deterministic and omit it */
  id?: string;
  accountId: string;
  /** ISO date YYYY-MM-DD */
  date: string;
  /** Signed integer cents (negative = outflow) */
  amountCents: number;
  payee: string;
  memo: string;
  fitid?: string;
}

export interface BalanceSnapshot {
  amountCents: number;
  /** ISO date YYYY-MM-DD */
  date: string;
}

export interface ParsedStatement {
  format: StatementFormat;
  accountId: string;
  accountType?: AccountType;
  /** ISO date YYYY-MM-DD */
  periodStart?: string;
  /** ISO date YYYY-MM-DD */
  periodEnd?: string;
  txns: RawTxn[];
  closingBalance?: BalanceSnapshot;
  /**
   * Balance before the first txn, only when the file states it or it can be derived exactly
   * (CSV running-balance column: earliest row balance − earliest row amount). Dated at the earliest row.
   */
  openingBalance?: BalanceSnapshot;
  rowsSeen: number;
}

export type CsvDateFormat = 'MM/DD/YYYY' | 'M/D/YY' | 'YYYY-MM-DD' | 'DD/MM/YYYY';

export type CsvField =
  | 'date'
  | 'description'
  | 'amount'
  | 'debit'
  | 'credit'
  | 'memo'
  | 'balance';

export type CsvColumns =
  | {
      date: number;
      description: number;
      amount: number;
      debit?: undefined;
      credit?: undefined;
      memo?: number;
      balance?: number;
    }
  | {
      date: number;
      description: number;
      amount?: undefined;
      debit: number;
      credit: number;
      memo?: number;
      balance?: number;
    };

export interface CsvProfile {
  id: string;
  name: string;
  headerSignature: string;
  dateFormat: CsvDateFormat;
  skipRows: number;
  columns: CsvColumns;
  invert: boolean;
}

export interface ColumnGuess {
  columnIndex: number;
  header: string;
  confidence: number; // 0..1
}

export interface MappingSampleRow {
  raw: string[];
  parsed?: {
    date?: string;
    description?: string;
    amountCents?: number;
    memo?: string;
    balanceCents?: number;
  };
}

export interface MappingProposal {
  headers: string[];
  headerSignature: string;
  skipRows: number;
  dateFormat: CsvDateFormat;
  invert: boolean;
  /** Best-guess 0-based column index per field */
  columns: Partial<Record<CsvField, number>>;
  /** Confidence score (0..1) per field */
  confidence: Record<CsvField, number>;
  /** Rich guess metadata per detected field */
  guesses: Partial<Record<CsvField, ColumnGuess>>;
  /** Sample rows from the file with raw cells and preview parse */
  sampleRows: MappingSampleRow[];
  /** Internal candidate rows for recomputing headerSignature if skipRows is edited */
  leadingRows?: string[][];
}

export interface ConfirmProposalEdits {
  id?: string;
  name?: string;
  dateFormat?: CsvDateFormat;
  skipRows?: number;
  invert?: boolean;
  columns?: Partial<Record<CsvField, number | string | null>>;
}

export interface ParseStatementOptions {
  fileName: string;
  accountId?: string;
  profiles?: readonly CsvProfile[];
}

export type ParseStatementResult =
  /**
   * One ParsedStatement per account statement in the file: OFX/QFX yields one per
   * STMTRS/CCSTMTRS (so >1 for multi-account files, never merged); CSV always yields exactly one.
   */
  | { kind: 'parsed'; statements: ParsedStatement[] }
  | { kind: 'needs-mapping'; proposal: MappingProposal };
