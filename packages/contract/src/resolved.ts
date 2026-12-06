import type { SourceRef } from './source-ref.js';

export type ResolvedSource = 'statement' | 'user' | 'derived' | 'assumed';

export interface ResolvedRange<T> {
  lo: T;
  hi: T;
}

export interface ResolvedMath {
  formula: string;
  inputs: Resolved<unknown>[];
}

export interface StatedResolved<T> {
  value: T;
  source: 'statement';
  range?: ResolvedRange<T>;
  from?: SourceRef[];
  math?: never;
}

export interface UserResolved<T> {
  value: T;
  source: 'user';
  range?: ResolvedRange<T>;
  from?: SourceRef[];
  math?: never;
}

export interface AssumedResolved<T> {
  value: T;
  source: 'assumed';
  range?: ResolvedRange<T>;
  from?: SourceRef[];
  math?: never;
}

export interface DerivedResolved<T> {
  value: T;
  source: 'derived';
  range?: ResolvedRange<T>;
  from?: SourceRef[];
  math: ResolvedMath;
}

export type Resolved<T> =
  | StatedResolved<T>
  | UserResolved<T>
  | AssumedResolved<T>
  | DerivedResolved<T>;

export function stated<T>(
  value: T,
  from?: SourceRef[],
  range?: ResolvedRange<T>,
): StatedResolved<T> {
  const out: StatedResolved<T> = { value, source: 'statement' };
  if (from !== undefined) out.from = from;
  if (range !== undefined) out.range = range;
  return out;
}

export function userSet<T>(
  value: T,
  from?: SourceRef[],
  range?: ResolvedRange<T>,
): UserResolved<T> {
  const out: UserResolved<T> = { value, source: 'user' };
  if (from !== undefined) out.from = from;
  if (range !== undefined) out.range = range;
  return out;
}

export function assumed<T>(
  value: T,
  from?: SourceRef[],
  range?: ResolvedRange<T>,
): AssumedResolved<T>;
export function assumed<T>(
  value: T,
  range: ResolvedRange<T>,
  from?: SourceRef[],
): AssumedResolved<T>;
export function assumed<T>(
  value: T,
  second?: SourceRef[] | ResolvedRange<T>,
  third?: ResolvedRange<T> | SourceRef[],
): AssumedResolved<T> {
  const out: AssumedResolved<T> = { value, source: 'assumed' };
  if (Array.isArray(second)) {
    out.from = second;
    if (third !== undefined && !Array.isArray(third)) {
      out.range = third;
    }
  } else if (second !== undefined) {
    out.range = second;
    if (Array.isArray(third)) {
      out.from = third;
    }
  } else if (third !== undefined && !Array.isArray(third)) {
    out.range = third;
  }
  return out;
}

export function derived<T>(
  value: T,
  formula: string,
  inputs: Resolved<unknown>[],
  range?: ResolvedRange<T>,
  from?: SourceRef[],
): DerivedResolved<T> {
  const out: DerivedResolved<T> = {
    value,
    source: 'derived',
    math: { formula, inputs },
  };
  if (range !== undefined) out.range = range;
  if (from !== undefined) out.from = from;
  return out;
}

export function isDerived<T>(
  resolved: Resolved<T>,
): resolved is DerivedResolved<T> {
  return resolved.source === 'derived';
}
