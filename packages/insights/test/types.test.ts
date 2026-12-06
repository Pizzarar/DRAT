import { expectTypeOf, it } from 'vitest';
import type { Resolved } from '@clearpath/contract';

it('derived without math fails to compile (checked by tsc --noEmit)', () => {
  // @ts-expect-error derived requires math
  const bad: Resolved<number> = { value: 1, source: 'derived' };
  const ok: Resolved<number> = { value: 1, source: 'statement' };
  expectTypeOf(ok.value).toBeNumber();
  void bad;
});
