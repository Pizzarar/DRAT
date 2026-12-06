export const SOURCE_REF_KINDS = [
  'statement',
  'txn',
  'balance',
  'account',
  'override',
  'fact',
] as const;

export type SourceRefKind = (typeof SOURCE_REF_KINDS)[number];

export interface SourceRef {
  kind: SourceRefKind;
  /** UUIDv7 identifier of the referenced record. */
  id: string;
}
