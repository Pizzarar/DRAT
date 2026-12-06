// WORKAROUND (SI-ADAPT): local copy of the `Resolved<T>` shape from docs/PLAN_UX_M4.md:14.
// Swapped for the shared Core/Engine type in SI-ADAPT.

export type Source = 'statement' | 'user' | 'derived' | 'assumed';

// Local SourceRef shape: pending the Core contract (SI-ADAPT).
export type SourceRef = { kind: 'txn'; id: string } | { kind: 'user'; key: string };

/**
 * Overlord-ruled shape. 'derived' MUST carry math; 'statement'/'user' SHOULD carry from[].
 * `range` is for uncertain values only; v1 has none, so it is never set.
 */
export interface Resolved<T> {
  value: T;
  source: Source;
  range?: { lo: T; hi: T };
  from?: SourceRef[];
  math?: { formula: string; inputs: Resolved<unknown>[] };
}

export const statement = <T>(value: T, from: SourceRef[]): Resolved<T> => ({ value, source: 'statement', from });
export const user = <T>(value: T, from: SourceRef[]): Resolved<T> => ({ value, source: 'user', from });
export const assumed = <T>(value: T): Resolved<T> => ({ value, source: 'assumed' });
export const derived = <T>(value: T, formula: string, inputs: Resolved<unknown>[]): Resolved<T> => ({
  value,
  source: 'derived',
  math: { formula, inputs },
});

/** Max per-txn inputs attached to a sum, keeps output size bounded and deterministic. */
export const MAX_INPUTS = 25;

/** Sum of resolved values -> derived. Inputs are capped (first MAX_INPUTS); the formula says so. */
export function sumResolved(label: string, parts: Resolved<number>[], sign: 1 | -1 = 1): Resolved<number> {
  const raw = parts.reduce((a, p) => a + p.value, 0);
  const shown = parts.slice(0, MAX_INPUTS);
  const more = parts.length - shown.length;
  const formula = `${label} = ${sign === -1 ? '-(' : '('}sum of ${parts.length} amounts${more > 0 ? `, first ${shown.length} shown` : ''})`;
  return derived(sign * raw, formula, shown);
}
