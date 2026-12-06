// WORKAROUND (SI-ADAPT): local copy of the `Resolved<T>` shape from docs/PLAN_UX_M4.md:14.
// Swapped for the shared Core/Engine type in SI-ADAPT.

export type Source = 'statement' | 'user' | 'derived' | 'assumed';

// Local mirror of @clearpath/contract (docs/PLAN_CORE_M0_SPIKE.md:45); SI-ADAPT swaps it to an import.
// Display labels are not stored. User category caps use {kind: 'fact', id: 'cap:<categoryId>'};
// the real id will be the Core fact/override UUID.
export type SourceRef = { kind: 'statement' | 'txn' | 'balance' | 'account' | 'override' | 'fact'; id: string };

type Math_ = { formula: string; inputs: Resolved<unknown>[] };

/**
 * Overlord-ruled shape. 'derived' MUST carry math (enforced by the type); 'statement'/'user' SHOULD carry from[].
 * `range` is for uncertain values only; v1 has none, so it is never set.
 */
export type Resolved<T> = (
  | { source: 'derived'; math: Math_ }
  | { source: 'statement' | 'user' | 'assumed'; math?: Math_ }
) & { value: T; label?: string; range?: { lo: T; hi: T }; from?: SourceRef[] };

export const statement = <T>(value: T, from: SourceRef[]): Resolved<T> => ({ value, source: 'statement', from });
export const user = <T>(value: T, from: SourceRef[], label?: string): Resolved<T> => ({ value, source: 'user', from, ...(label ? { label } : {}) });
export const assumed = <T>(value: T): Resolved<T> => ({ value, source: 'assumed' });
export const derived = <T>(value: T, formula: string, inputs: Resolved<unknown>[], label?: string): Resolved<T> => ({
  value,
  source: 'derived',
  math: { formula, inputs },
  ...(label ? { label } : {}),
});

/** Max per-txn inputs attached to a sum, keeps output size bounded and deterministic. */
export const MAX_INPUTS = 25;

/** Sum of resolved values -> derived. Inputs are capped (first MAX_INPUTS); the formula says so. */
export function sumResolved(label: string, parts: Resolved<number>[], sign: 1 | -1 = 1): Resolved<number> {
  const raw = parts.reduce((a, p) => a + p.value, 0);
  const shown = parts.slice(0, MAX_INPUTS);
  const more = parts.length - shown.length;
  const formula = `${label} = ${sign === -1 ? '-(' : '('}sum of ${parts.length} amounts${more > 0 ? `, first ${shown.length} shown` : ''})`;
  return derived(sign * raw, formula, shown, label);
}
