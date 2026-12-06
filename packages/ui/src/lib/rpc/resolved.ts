import type { IsoDate, Resolved, Source, SourceRef } from './types';

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** Mock-side registry backing sources.describe for statement/fact/override refs. */
export const refRegistry = new Map<string, string>();
export const refKey = (ref: SourceRef) => `${ref.kind}:${ref.id}`;

const DESCRIBE_PREFIX: Record<string, string> = {
  statement: 'Synthetic statement, Nov 2026: ',
  fact: 'You entered: ',
  override: 'You changed this on 2026-12-06: ',
};

export function makeRef(kind: SourceRef['kind'], label: string, id = slug(label)): SourceRef {
  const ref: SourceRef = { kind, id };
  const prefix = DESCRIBE_PREFIX[kind];
  if (prefix) refRegistry.set(refKey(ref), prefix + label);
  return ref;
}

interface Opts<T> {
  ref?: SourceRef;
  range?: { lo: T; hi: T };
}

/** Leaf value. 'statement' -> statement ref, 'user' -> 'fact' ref unless opts.ref says otherwise. */
export function r<T>(value: T, source: Source, label?: string, opts: Opts<T> = {}): Resolved<T> {
  const out: Resolved<T> = { value, source };
  if (label) out.label = label;
  if (opts.range) out.range = opts.range;
  if (source === 'statement' || source === 'user') {
    out.from = [opts.ref ?? makeRef(source === 'statement' ? 'statement' : 'fact', label ?? 'value')];
  }
  return out;
}

/** A user edit that replaces a derived/imported value. */
export function override<T>(value: T, label: string, id?: string): Resolved<T> {
  return { value, source: 'user', label, from: [makeRef('override', label, id)] };
}

export function derived<T>(
  value: T,
  label: string,
  formula: string,
  inputs: Resolved<unknown>[],
  range?: { lo: T; hi: T },
): Resolved<T> {
  const out: Resolved<T> = { value, source: 'derived', label, math: { formula, inputs } };
  if (range) out.range = range;
  return out;
}

export function sumOf(label: string, inputs: Resolved<number>[], formula = 'sum of inputs'): Resolved<number> {
  return derived(
    inputs.reduce((a, x) => a + x.value, 0),
    label,
    formula,
    inputs,
  );
}

export function addMonths(d: IsoDate, n: number): IsoDate {
  const [y, m, day] = d.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + n, day)).toISOString().slice(0, 10);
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
