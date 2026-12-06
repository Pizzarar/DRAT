// Ledger record types for the block C LedgerStore.
// WORKAROUND until @core-2 publishes the storage API + facts schema.
// Follow-ups: IMPORT-STORE-SWAP (storage), IMPORT-SCHEMA-ADAPT (schema).
import type { DerivedResolved, Resolved } from '@clearpath/contract';
import type { AccountType, RawTxn, StatementFormat } from './types.js';

/** Reconcile status of one import batch (statement file). */
export type BatchStatus =
  /** Opening + Σtxns == closing. */
  | 'verified'
  /** Opening + Σtxns != closing: soft failure, a review item carries the gap. */
  | 'unverified'
  /** Could not be checked (first statement, no closing in file, missing predecessor, ...). Never a hard reject. */
  | 'unchecked';

export interface LedgerAccount {
  /** UUIDv7 minted by the store. */
  id: string;
  /** Stable external identity from the statement (OFX ACCTID / masked id, or caller-supplied for CSV). */
  externalKey: string;
  type: AccountType | null;
  /** Insertion order (store-local). */
  seq: number;
}

export interface NewAccount {
  externalKey: string;
  type: AccountType | null;
}

export interface LedgerBalance {
  /** UUIDv7 minted by the store; valid as SourceRef {kind:'balance'}. */
  id: string;
  amountCents: number;
  /** ISO date the balance is as of. */
  date: string;
}

/** One import batch = one statement file for one account. */
export interface LedgerStatement {
  /** UUIDv7 minted by the store; valid as SourceRef {kind:'statement'}. */
  id: string;
  accountId: string;
  fileName: string;
  /** Lowercase hex sha256 of the file bytes (dedupe layer a, unique per account). */
  fileSha256: string;
  format: StatementFormat;
  periodStart: string | null;
  periodEnd: string | null;
  /** Closing balance stated in the file (OFX LEDGERBAL, CSV last running balance). */
  closing: LedgerBalance | null;
  /** Opening balance stated/derived from the file itself (CSV running-balance column). */
  opening: LedgerBalance | null;
  rowsSeen: number;
  rowsNew: number;
  rowsDup: number;
  /**
   * Rows of this file skipped as likely duplicates (subset of rowsDup). While > 0 the statement
   * is never 'verified': its balance only adds up if those rows really are the matched txns.
   */
  rowsLikelyDup: number;
  status: BatchStatus;
  /** closing − (opening + Σtxns) when checked, else null. Negative = bank closing lower than the file explains. */
  gapCents: number | null;
  /** Human-readable reconcile reason (always set once reconciled). */
  reconcileNote: string | null;
  /** Insertion order (store-local). */
  seq: number;
}

export interface NewStatement {
  accountId: string;
  fileName: string;
  fileSha256: string;
  format: StatementFormat;
  periodStart: string | null;
  periodEnd: string | null;
  closing: { amountCents: number; date: string } | null;
  opening: { amountCents: number; date: string } | null;
  rowsSeen: number;
}

export interface StatementPatch {
  rowsNew?: number;
  rowsDup?: number;
  rowsLikelyDup?: number;
  status?: BatchStatus;
  gapCents?: number | null;
  reconcileNote?: string | null;
}

export interface LedgerTxn {
  /** UUIDv7 minted by the store at insert; valid as SourceRef {kind:'txn'}. */
  id: string;
  accountId: string;
  /** Batch that first brought this txn into the ledger. */
  statementId: string;
  date: string;
  amountCents: number;
  payee: string;
  memo: string;
  fitid: string | null;
  /** `fitid:<FITID>` or `row:<sha256 hex>`; unique per account. */
  dedupeKey: string;
  /** Layer-(c) `row:<sha256 hex>` computed for every row (= dedupeKey for row-layer txns). Informational, not unique. */
  rowKey: string;
  descNorm: string;
  /** Insertion order (store-local). */
  seq: number;
}

export interface NewTxn {
  accountId: string;
  statementId: string;
  date: string;
  amountCents: number;
  payee: string;
  memo: string;
  fitid: string | null;
  dedupeKey: string;
  rowKey: string;
  descNorm: string;
}

export interface TxnRange {
  /** Exclusive lower bound (ISO date). */
  after?: string;
  /** Exclusive upper bound (ISO date). */
  before?: string;
}

export type ReviewItemKind =
  | 'reconcile-unverified'
  | 'reconcile-unchecked'
  /** Row skipped as a duplicate of a differently-keyed ledger txn (OFX↔CSV overlap, reissued FITID). */
  | 'likely-duplicate'
  /** Row inserted, but a same-amount txn within ±2 days from a file of the other format family exists. */
  | 'possible-duplicate';

export interface ReviewItem {
  kind: ReviewItemKind;
  accountId: string;
  statementId: string;
  fileName: string;
  message: string;
  /** Present for 'reconcile-unverified'. */
  gap?: DerivedResolved<number>;
  /**
   * Present for 'likely-duplicate' / 'possible-duplicate': the incoming row (accountId = ledger
   * account id). `id` is set only when the row was inserted ('possible-duplicate').
   */
  txn?: RawTxn;
  /** Present for duplicate items: the existing ledger txn it matched. */
  matchedTxnId?: string;
  /** Present for duplicate items: why it matched. */
  reason?: string;
}

export interface StatementReconcile {
  statementId: string;
  fileName: string;
  status: BatchStatus;
  /** True when the statement is part of the account's period chain; false for overlapping/undated files. */
  inChain: boolean;
  opening: Resolved<number> | null;
  /** Gap = closing − (opening + Σtxns), present whenever the statement was checked (0 when verified). */
  gap: DerivedResolved<number> | null;
  note: string;
}

export interface ImportOptions {
  fileName: string;
  /**
   * Force the ledger account (store id). Default: resolve/create by ParsedStatement.accountId.
   * Only valid for single-statement imports.
   */
  accountId?: string;
}

export interface ImportResult {
  batchId: string;
  accountId: string;
  status: BatchStatus;
  /** True when the exact same file was already imported for this account (dedupe layer a): nothing was written. */
  duplicateFile: boolean;
  rowsSeen: number;
  rowsNew: number;
  rowsDup: number;
  gap?: DerivedResolved<number>;
  /** Items for this batch plus any other batch of the account whose status changed because of this import. */
  reviewItems: ReviewItem[];
}
