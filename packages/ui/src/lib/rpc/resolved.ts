import {
  assumed,
  derived as contractDerived,
  stated,
  userSet,
  type Resolved,
  type ResolvedOptions,
  type ResolvedRange,
  type ResolvedSource,
  type SourceRef,
} from '@clearpath/contract';
import type { IsoDate } from './types';

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** Mock-side registry backing sources.describe for statement/fact/override refs. One per mock instance. */
export type RefRegistry = Map<string, string>;
export const refKey = (ref: SourceRef) => `${ref.kind}:${ref.id}`;

const DESCRIBE_PREFIX: Partial<Record<SourceRef['kind'], string>> = {
  statement: 'Synthetic statement, Nov 2026: ',
  fact: 'You entered: ',
  override: 'You changed this on 2026-12-06: ',
};

interface Opts<T> {
  ref?: SourceRef;
  range?: ResolvedRange<T>;
}

export type LeafSource = Exclude<ResolvedSource, 'derived'>;
export type LeafFn = <T>(value: T, source: LeafSource, label?: string, opts?: Opts<T>) => Resolved<T>;

export interface Leaves {
  makeRef(kind: SourceRef['kind'], label: string, id?: string): SourceRef;
  /** Leaf value. 'statement' -> statement ref, 'user' -> 'fact' ref unless opts.ref says otherwise. */
  r: LeafFn;
  /** A user edit that replaces a derived/imported value. */
  override<T>(value: T, label: string, id?: string): Resolved<T>;
}

/** Leaf builders bound to one registry (closed over, no module state): each mock instance owns its own. */
export function createLeaves(registry: RefRegistry): Leaves {
  function makeRef(kind: SourceRef['kind'], label: string, id = slug(label)): SourceRef {
    const ref: SourceRef = { kind, id };
    const prefix = DESCRIBE_PREFIX[kind];
    if (prefix) registry.set(refKey(ref), prefix + label);
    return ref;
  }

  const r: LeafFn = (value, source, label, opts = {}) => {
    const o: ResolvedOptions<typeof value> = {};
    if (label) o.label = label;
    if (opts.range) o.range = opts.range;
    if (source === 'assumed') return assumed(value, o);
    o.from = [opts.ref ?? makeRef(source === 'statement' ? 'statement' : 'fact', label ?? 'value')];
    return source === 'statement' ? stated(value, o) : userSet(value, o);
  };

  function override<T>(value: T, label: string, id?: string): Resolved<T> {
    return userSet(value, { label, from: [makeRef('override', label, id)] });
  }

  return { makeRef, r, override };
}

/**
 * Test-only arithmetic checks: recompute a derived value from its inputs.
 * Kept in a side table (not a Resolved field) so the wire shape is unchanged.
 */
export type Check = (inputs: Resolved<unknown>[]) => unknown;
const checks = new WeakMap<object, Check>();
export const checkOf = (x: Resolved<unknown>): Check | undefined => checks.get(x);
/** Numeric inputs only (ignores non-numeric context inputs like an override marker). */
export const nums = (inputs: Resolved<unknown>[]): number[] =>
  inputs.filter((i) => typeof i.value === 'number').map((i) => i.value as number);

export function derived<T>(
  value: T,
  label: string,
  formula: string,
  inputs: Resolved<unknown>[],
  opts: { range?: ResolvedRange<T>; check?: Check } = {},
): Resolved<T> {
  const o: ResolvedOptions<T> = { label };
  if (opts.range) o.range = opts.range;
  const out = contractDerived(value, formula, inputs, o);
  if (opts.check) checks.set(out, opts.check);
  return out;
}

export function sumOf(label: string, inputs: Resolved<number>[], formula = 'sum of inputs'): Resolved<number> {
  return derived(
    inputs.reduce((a, x) => a + x.value, 0),
    label,
    formula,
    inputs,
    { check: (ins) => nums(ins).reduce((a, x) => a + x, 0) },
  );
}

export function addMonths(d: IsoDate, n: number): IsoDate {
  const [y, m, day] = d.split('-').map(Number);
  // Clamp to the last day of the target month (2026-01-31 + 1 month = 2026-02-28).
  const lastDay = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + n, Math.min(day, lastDay))).toISOString().slice(0, 10);
}

export function addDays(d: IsoDate, n: number): IsoDate {
  const t = new Date(d + 'T00:00:00Z');
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
}

export function daysBetween(a: IsoDate, b: IsoDate): number {
  return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
}

export function monthsBetween(a: IsoDate, b: IsoDate): number {
  const [ay, am] = a.split('-').map(Number);
  const [by, bm] = b.split('-').map(Number);
  return (by - ay) * 12 + (bm - am);
}

export function median3(a: number, b: number, c: number): number {
  return [a, b, c].sort((x, y) => x - y)[1];
}
