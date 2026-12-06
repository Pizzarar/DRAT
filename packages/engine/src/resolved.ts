/**
 * Resolved<T>: a value plus where it came from.
 *
 * The type and the plain constructors are owned by `@clearpath/contract`
 * (Core). This module keeps the engine's historical import path
 * (`./resolved.js`) and a thin adapter over Core's helpers so engine call
 * sites keep one signature: `(value, from?, opts?)`.
 *
 * Differences from Core's helpers (all adapted here):
 * - stated/userSet take `(value, from, {label?, range?})`; Core's positional
 *   form is `(value, from?, range?, label?)`.
 * - derived() sets `from` to the de-duplicated union of the inputs' refs
 *   (first-seen order) and rejects an empty formula; Core's does neither.
 * - assumed() takes `{label?, range?, from?}`; Core's `math` is `never` on
 *   assumed values, so an assumed value never carries `math`.
 */

import {
  assumed as coreAssumed,
  derived as coreDerived,
  stated as coreStated,
  userSet as coreUserSet,
  type AssumedResolved,
  type DerivedResolved,
  type Resolved,
  type ResolvedMath,
  type ResolvedRange,
  type ResolvedSource,
  type SourceRef,
  type SourceRefKind,
  type StatedResolved,
  type UserResolved,
} from "@clearpath/contract";

export { isDerived, SOURCE_REF_KINDS } from "@clearpath/contract";
export type {
  AssumedResolved,
  DerivedResolved,
  Resolved,
  ResolvedMath,
  ResolvedRange,
  ResolvedSource,
  SourceRef,
  SourceRefKind,
  StatedResolved,
  UserResolved,
};

export interface ResolvedOpts<T> {
  label?: string;
  range?: ResolvedRange<T>;
}

export function stated<T>(value: T, from: SourceRef[], opts: ResolvedOpts<T> = {}): StatedResolved<T> {
  return coreStated(value, { from: [...from], ...clean(opts) });
}

export function userSet<T>(value: T, from: SourceRef[] = [], opts: ResolvedOpts<T> = {}): UserResolved<T> {
  return coreUserSet(value, { from: [...from], ...clean(opts) });
}

export function assumed<T>(value: T, opts: ResolvedOpts<T> & { from?: SourceRef[] } = {}): AssumedResolved<T> {
  const { from, ...rest } = opts;
  return coreAssumed(value, { ...clean(rest), ...(from !== undefined ? { from: [...from] } : {}) });
}

export function derived<T>(
  value: T,
  formula: string,
  inputs: readonly Resolved<unknown>[],
  opts: ResolvedOpts<T> = {},
): DerivedResolved<T> {
  if (formula.trim() === "") throw new Error("derived() requires a non-empty formula");
  return coreDerived(value, formula, [...inputs], { from: unionRefs(inputs), ...clean(opts) });
}

/** De-duplicated (by kind+id) union of the inputs' refs, in first-seen order. */
export function unionRefs(inputs: readonly Resolved<unknown>[]): SourceRef[] {
  const seen = new Set<string>();
  const out: SourceRef[] = [];
  for (const r of inputs) {
    for (const ref of r.from ?? []) {
      const key = `${ref.kind}\u0000${ref.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ kind: ref.kind, id: ref.id });
    }
  }
  return out;
}

/** Drop undefined keys (exactOptionalPropertyTypes) and copy the range. */
function clean<T>(opts: ResolvedOpts<T>): { label?: string; range?: ResolvedRange<T> } {
  const out: { label?: string; range?: ResolvedRange<T> } = {};
  if (opts.label !== undefined) out.label = opts.label;
  if (opts.range !== undefined) out.range = { lo: opts.range.lo, hi: opts.range.hi };
  return out;
}
