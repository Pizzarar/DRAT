// Compile-time guard, checked by `svelte-check` (see tsconfig include). Not imported at runtime.
// If @clearpath/contract is ever loosened so a derived value needs no math, the
// expect-error markers below stop erroring and `check` fails.
import type { Resolved } from '@clearpath/contract';

// @ts-expect-error derived values must carry math
export const derivedWithoutMath: Resolved<number> = { source: 'derived', value: 1 };

// Non-derived values must not carry math.
// @ts-expect-error math is forbidden on non-derived values
export const statedWithMath: Resolved<number> = { source: 'statement', value: 1, math: { formula: 'x', inputs: [] } };
