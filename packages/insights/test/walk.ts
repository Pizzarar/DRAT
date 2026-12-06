import { expect } from 'vitest';
import type { Resolved } from '@clearpath/contract';

const isResolved = (x: unknown): x is Resolved<unknown> =>
  typeof x === 'object' && x !== null && 'source' in x && 'value' in x &&
  ['statement', 'user', 'derived', 'assumed'].includes((x as Resolved<unknown>).source);

/** Recursively visit every Resolved in an output, descending into math.inputs; returns the count. */
export function assertResolvedContract(out: unknown, seen = new Set<object>()): number {
  if (typeof out !== 'object' || out === null || seen.has(out)) return 0;
  seen.add(out);
  let count = 0;
  if (isResolved(out)) {
    count++;
    expect(out.range).toBeUndefined();
    if (out.source === 'derived') {
      expect(out.math, 'derived needs math').toBeDefined();
      expect(out.math!.formula.length).toBeGreaterThan(0);
    }
    if (out.source === 'statement') expect(out.from?.length ?? 0, 'statement needs from[]').toBeGreaterThan(0);
    if (out.source === 'user') expect(out.from?.length ?? 0).toBeGreaterThan(0);
  }
  for (const v of Object.values(out)) count += assertResolvedContract(v, seen);
  return count;
}
