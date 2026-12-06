export type {
  AccountType,
  BalanceSnapshot,
  Cadence,
  ColumnGuess,
  ConfirmProposalEdits,
  CsvColumns,
  CsvDateFormat,
  CsvField,
  CsvProfile,
  MappingProposal,
  MappingSampleRow,
  ParsedStatement,
  ParseStatementOptions,
  ParseStatementResult,
  RawTxn,
  RecurringSeries,
  SeriesCharge,
  SeriesKind,
  StatementFormat,
} from './types.js';

export {
  SOURCE_REF_KINDS,
  assumed,
  derived,
  isDerived,
  stated,
  userSet,
  type AssumedResolved,
  type DerivedResolved,
  type Resolved,
  type ResolvedMath,
  type ResolvedOptions,
  type ResolvedRange,
  type ResolvedSource,
  type SourceRef,
  type SourceRefKind,
  type StatedResolved,
  type UserResolved,
} from '@clearpath/contract';

export {
  createUuidV7Generator,
  uuidv7,
  type UuidV7Options,
} from './id.js';

export {
  BUILTIN_CSV_PROFILES,
  buildMappingProposal,
  computeCanonicalBuiltinSignature,
  computeHeaderSignature,
  confirmProposal,
  matchCsvProfile,
  normalizeHeaderCell,
  ParseError,
  parseAmountToCents,
  parseCsv,
  parseCsvDate,
  parseCsvRows,
  parseOfx,
  parseOfxDate,
  parseStatement,
} from './parse/index.js';

export type { ParseCsvOptions, ParseOfxOptions } from './parse/index.js';

export {
  normalizeMerchant,
  type NormalizedMerchant,
} from './merchant.js';

export {
  DEFAULT_RULES,
  categoryOf,
  confirmCategory,
  type CategorizableTxn,
  type CategorizeContext,
  type CategoryOverride,
  type ConfirmCategoryOptions,
  type ConfirmCategoryResult,
  type DefaultRule,
  type LearnedRule,
} from './categorize.js';

export { findTransfers, MAX_TRANSFER_GAP_DAYS } from './transfers.js';
export type { DetectAccount, DetectTxn, TransferKind, TransferPair } from './transfers.js';
export { detectRecurring, seriesId, fnv1a, AMOUNT_TOLERANCE } from './detect.js';
export type { DetectOptions } from './detect.js';

export { MemoryLedgerStore, type LedgerStore, type MemoryLedgerStoreOptions } from './ledger.js';
export type {
  BatchStatus,
  ImportOptions,
  ImportResult,
  LedgerAccount,
  LedgerBalance,
  LedgerStatement,
  LedgerTxn,
  NewAccount,
  NewStatement,
  NewTxn,
  ReviewItem,
  ReviewItemKind,
  StatementPatch,
  StatementReconcile,
  TxnRange,
} from './ledger-types.js';
export {
  computeDedupeKeys,
  fileSha256,
  normalizeDescription,
  sha256Hex,
  type DedupeKey,
} from './dedupe.js';
export { GAP_FORMULA, computeReconcile, reconcileAccount, reviewItemsFor } from './reconcile.js';
export { NEAR_MATCH_DAYS, importStatement, importStatements } from './importer.js';
