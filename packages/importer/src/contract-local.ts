// WORKAROUND until @clearpath/contract (Core B0) merges; follow-up IMPORT-CONTRACT-SWAP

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

export type ResolvedSource = 'statement' | 'user' | 'derived' | 'assumed';

export interface ResolvedRange<T> {
  lo: T;
  hi: T;
}

export interface ResolvedMath {
  formula: string;
  inputs: Resolved<unknown>[];
}

export interface ResolvedOptions<T> {
  /** Quantity name for Show-the-math (e.g. 'APR', 'balance'), not a SourceRef display label. */
  label?: string;
  range?: ResolvedRange<T>;
  from?: SourceRef[];
}

export interface StatedResolved<T> {
  value: T;
  source: 'statement';
  label?: string;
  range?: ResolvedRange<T>;
  from?: SourceRef[];
  math?: never;
}

export interface UserResolved<T> {
  value: T;
  source: 'user';
  label?: string;
  range?: ResolvedRange<T>;
  from?: SourceRef[];
  math?: never;
}

export interface AssumedResolved<T> {
  value: T;
  source: 'assumed';
  label?: string;
  range?: ResolvedRange<T>;
  from?: SourceRef[];
  math?: never;
}

export interface DerivedResolved<T> {
  value: T;
  source: 'derived';
  label?: string;
  range?: ResolvedRange<T>;
  from?: SourceRef[];
  math: ResolvedMath;
}

export type Resolved<T> =
  | StatedResolved<T>
  | UserResolved<T>
  | AssumedResolved<T>
  | DerivedResolved<T>;

function isRange<T>(val: unknown): val is ResolvedRange<T> {
  return typeof val === 'object' && val !== null && 'lo' in val && 'hi' in val;
}

function applyOptions<T>(
  target: { label?: string; range?: ResolvedRange<T>; from?: SourceRef[] },
  options: ResolvedOptions<T>
): void {
  if (options.label !== undefined) target.label = options.label;
  if (options.from !== undefined) target.from = options.from;
  if (options.range !== undefined) target.range = options.range;
}

export function stated<T>(
  value: T,
  from?: SourceRef[],
  range?: ResolvedRange<T>,
  label?: string
): StatedResolved<T>;
export function stated<T>(
  value: T,
  options: ResolvedOptions<T>
): StatedResolved<T>;
export function stated<T>(
  value: T,
  fromOrOptions?: SourceRef[] | ResolvedOptions<T>,
  range?: ResolvedRange<T>,
  label?: string
): StatedResolved<T> {
  const out: StatedResolved<T> = { value, source: 'statement' };
  if (fromOrOptions !== undefined && !Array.isArray(fromOrOptions)) {
    applyOptions(out, fromOrOptions);
    return out;
  }
  if (fromOrOptions !== undefined) out.from = fromOrOptions;
  if (range !== undefined) out.range = range;
  if (label !== undefined) out.label = label;
  return out;
}

export function userSet<T>(
  value: T,
  from?: SourceRef[],
  range?: ResolvedRange<T>,
  label?: string
): UserResolved<T>;
export function userSet<T>(
  value: T,
  options: ResolvedOptions<T>
): UserResolved<T>;
export function userSet<T>(
  value: T,
  fromOrOptions?: SourceRef[] | ResolvedOptions<T>,
  range?: ResolvedRange<T>,
  label?: string
): UserResolved<T> {
  const out: UserResolved<T> = { value, source: 'user' };
  if (fromOrOptions !== undefined && !Array.isArray(fromOrOptions)) {
    applyOptions(out, fromOrOptions);
    return out;
  }
  if (fromOrOptions !== undefined) out.from = fromOrOptions;
  if (range !== undefined) out.range = range;
  if (label !== undefined) out.label = label;
  return out;
}

export function assumed<T>(
  value: T,
  from?: SourceRef[],
  range?: ResolvedRange<T>,
  label?: string
): AssumedResolved<T>;
export function assumed<T>(
  value: T,
  range: ResolvedRange<T>,
  from?: SourceRef[],
  label?: string
): AssumedResolved<T>;
export function assumed<T>(
  value: T,
  options: ResolvedOptions<T>
): AssumedResolved<T>;
export function assumed<T>(
  value: T,
  second?: SourceRef[] | ResolvedRange<T> | ResolvedOptions<T>,
  third?: ResolvedRange<T> | SourceRef[],
  label?: string
): AssumedResolved<T> {
  const out: AssumedResolved<T> = { value, source: 'assumed' };
  if (Array.isArray(second)) {
    out.from = second;
    if (isRange<T>(third)) out.range = third;
    if (label !== undefined) out.label = label;
    return out;
  }
  if (isRange<T>(second)) {
    out.range = second;
    if (Array.isArray(third)) out.from = third;
    if (label !== undefined) out.label = label;
    return out;
  }
  if (second !== undefined) {
    applyOptions(out, second);
    return out;
  }
  if (isRange<T>(third)) out.range = third;
  if (label !== undefined) out.label = label;
  return out;
}

export function derived<T>(
  value: T,
  formula: string,
  inputs: Resolved<unknown>[],
  range?: ResolvedRange<T>,
  label?: string,
  from?: SourceRef[]
): DerivedResolved<T>;
export function derived<T>(
  value: T,
  formula: string,
  inputs: Resolved<unknown>[],
  options: ResolvedOptions<T>
): DerivedResolved<T>;
export function derived<T>(
  value: T,
  formula: string,
  inputs: Resolved<unknown>[],
  rangeOrOptions?: ResolvedRange<T> | ResolvedOptions<T>,
  label?: string,
  from?: SourceRef[]
): DerivedResolved<T> {
  const out: DerivedResolved<T> = {
    value,
    source: 'derived',
    math: { formula, inputs },
  };
  if (rangeOrOptions !== undefined && !isRange<T>(rangeOrOptions)) {
    applyOptions(out, rangeOrOptions);
    return out;
  }
  if (rangeOrOptions !== undefined) out.range = rangeOrOptions;
  if (label !== undefined) out.label = label;
  if (from !== undefined) out.from = from;
  return out;
}

export function isDerived<T>(
  resolved: Resolved<T>
): resolved is DerivedResolved<T> {
  return resolved.source === 'derived';
}
