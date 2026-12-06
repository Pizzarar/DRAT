/**
 * Resolved<T>: a value plus where it came from.
 *
 * LOCAL COPY until @core-2 publishes its contract file (packages/contract,
 * `@clearpath/contract`); swap to Core's import. Shape follows the Overlord
 * ruling of 2026-12-06 + Core's additions (PLAN_CORE_M0_SPIKE.md B0):
 *
 *   { value, source: 'statement'|'user'|'derived'|'assumed',
 *     range?: {lo, hi}, from?: SourceRef[], math?: {formula, inputs}, label? }
 *
 * Rules:
 * - `derived` values MUST carry `math` (enforced by the type: the derived member
 *   of the union requires it), so "Show the math" works for every number.
 * - `statement` / `user` values SHOULD carry `from[]`.
 * - `range` appears only when the value is uncertain.
 * - `assumed` values may have an empty/absent `from[]`; the reason goes in
 *   `label` or `math.formula`.
 */

export type SourceKind = "statement" | "txn" | "balance" | "account" | "override" | "fact";

/** Pointer to the record a value came from. `id` is a UUIDv7 string. */
export interface SourceRef {
  kind: SourceKind;
  id: string;
}

export type Source = "statement" | "user" | "derived" | "assumed";

export interface Range<T> {
  lo: T;
  hi: T;
}

export interface ResolvedMath {
  formula: string;
  inputs: Resolved<unknown>[];
}

interface ResolvedBase<T> {
  value: T;
  range?: Range<T>;
  from?: SourceRef[];
  /** Names the quantity for Show-the-math, e.g. "Visa APR", "Total interest". */
  label?: string;
}

export interface StatementValue<T> extends ResolvedBase<T> {
  source: "statement";
  math?: ResolvedMath;
}
export interface UserValue<T> extends ResolvedBase<T> {
  source: "user";
  math?: ResolvedMath;
}
export interface AssumedValue<T> extends ResolvedBase<T> {
  source: "assumed";
  math?: ResolvedMath;
}
export interface DerivedValue<T> extends ResolvedBase<T> {
  source: "derived";
  math: ResolvedMath;
}

export type Resolved<T> = StatementValue<T> | UserValue<T> | DerivedValue<T> | AssumedValue<T>;

export interface ResolvedOpts<T> {
  label?: string;
  range?: Range<T>;
}

// ---------------------------------------------------------------------------
// Helper signatures (names match Core's contract so the swap is mechanical):
//
//   stated<T>(value: T, from: SourceRef[], opts?: {label?, range?}): StatementValue<T>
//   userSet<T>(value: T, from?: SourceRef[], opts?: {label?, range?}): UserValue<T>
//   assumed<T>(value: T, opts?: {label?, range?, from?, math?}): AssumedValue<T>
//   derived<T>(value: T, formula: string, inputs: Resolved<unknown>[], opts?: {label?, range?}): DerivedValue<T>
//
// `derived()` sets `from` to the de-duplicated union of its inputs' refs, in
// first-seen order (stable, deterministic).
// ---------------------------------------------------------------------------

export function stated<T>(value: T, from: SourceRef[], opts: ResolvedOpts<T> = {}): StatementValue<T> {
  const r: StatementValue<T> = { value, source: "statement", from: [...from] };
  return withOpts(r, opts);
}

export function userSet<T>(value: T, from: SourceRef[] = [], opts: ResolvedOpts<T> = {}): UserValue<T> {
  const r: UserValue<T> = { value, source: "user", from: [...from] };
  return withOpts(r, opts);
}

export function assumed<T>(
  value: T,
  opts: ResolvedOpts<T> & { from?: SourceRef[]; math?: ResolvedMath } = {},
): AssumedValue<T> {
  const out: AssumedValue<T> = withOpts<T, AssumedValue<T>>({ value, source: "assumed" }, opts);
  if (opts.from !== undefined) out.from = [...opts.from];
  if (opts.math !== undefined) out.math = opts.math;
  return out;
}

export function derived<T>(
  value: T,
  formula: string,
  inputs: readonly Resolved<unknown>[],
  opts: ResolvedOpts<T> = {},
): DerivedValue<T> {
  if (formula.trim() === "") throw new Error("derived() requires a non-empty formula");
  const r: DerivedValue<T> = {
    value,
    source: "derived",
    from: unionRefs(inputs),
    math: { formula, inputs: [...inputs] },
  };
  return withOpts(r, opts);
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

function withOpts<T, R extends ResolvedBase<T>>(r: R, opts: ResolvedOpts<T>): R {
  if (opts.label !== undefined) r.label = opts.label;
  if (opts.range !== undefined) r.range = { lo: opts.range.lo, hi: opts.range.hi };
  return r;
}
