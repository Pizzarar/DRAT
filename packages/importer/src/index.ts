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
