import { derived, type Resolved } from '@clearpath/contract';

/** Max per-txn inputs attached to a sum, keeps output size bounded and deterministic. */
export const MAX_INPUTS = 25;

/** Sum of resolved values -> derived. Inputs are capped (first MAX_INPUTS); the formula says so. */
export function sumResolved(label: string, parts: Resolved<number>[], sign: 1 | -1 = 1): Resolved<number> {
  const raw = parts.reduce((a, p) => a + p.value, 0);
  const shown = parts.slice(0, MAX_INPUTS);
  const more = parts.length - shown.length;
  const formula = `${label} = ${sign === -1 ? '-(' : '('}sum of ${parts.length} amounts${more > 0 ? `, first ${shown.length} shown` : ''})`;
  return derived(sign * raw, formula, shown, { label });
}
