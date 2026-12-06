import {
  assumed,
  derived,
  isDerived,
  stated,
  userSet,
  type Resolved,
  type RpcRequest,
  type RpcResponse,
  type SourceRef,
} from '../src/index.js';

// Positive type checks (including quantity label on every Resolved variant)
const validTxnRef: SourceRef = {
  kind: 'txn',
  id: '01939b9a-0000-7000-8000-000000000010',
};
const validFactRef: SourceRef = {
  kind: 'fact',
  id: '01939b9a-0000-7000-8000-000000000011',
};

const s: Resolved<number> = stated(100, { label: 'balance', from: [validTxnRef] });
const u: Resolved<number> = userSet(200, [validFactRef], undefined, 'budget');
const a: Resolved<number> = assumed(300, {
  label: 'APR',
  range: { lo: 250, hi: 350 },
});
const d: Resolved<number> = derived(600, 's + u + a', [s, u, a], {
  label: 'total',
});

function checkNarrowing(val: Resolved<number>): string {
  const prefix = val.label !== undefined ? `${val.label}=` : '';
  if (isDerived(val)) {
    return `${prefix}${val.value}: ${val.math.formula} (${val.math.inputs.length})`;
  }
  switch (val.source) {
    case 'statement':
    case 'user':
    case 'assumed':
      return `${prefix}${val.source}:${val.value}`;
    default: {
      const exhaustive: never = val;
      return exhaustive;
    }
  }
}

void checkNarrowing(d);

// RPC envelope positive checks
const req: RpcRequest<{ password: string }, 'vault.open'> = {
  method: 'vault.open',
  params: { password: 'secret' },
};
void req;

function checkRpc(res: RpcResponse<{ unlocked: boolean }>): string {
  if (res.ok) {
    return String(res.result.unlocked);
  }
  return `${res.error.code}: ${res.error.message}`;
}
void checkRpc({ ok: true, result: { unlocked: true } });
void checkRpc({ ok: false, error: { code: 'LOCKED', message: 'Vault locked' } });

// Negative type checks (must fail if // @ts-expect-error is removed)

// 1. 'derived' without math
// @ts-expect-error — 'derived' variant requires math
const derivedWithoutMath: Resolved<number> = { value: 100, source: 'derived' };
void derivedWithoutMath;

// 2. math on a 'statement' value
// @ts-expect-error — 'statement' variant forbids math
const statementWithMath: Resolved<number> = {
  value: 100,
  source: 'statement',
  math: { formula: '100', inputs: [] },
};
void statementWithMath;

// 2b. math on 'user' and 'assumed' values
// @ts-expect-error — 'user' variant forbids math
const userWithMath: Resolved<number> = {
  value: 100,
  source: 'user',
  math: { formula: '100', inputs: [] },
};
void userWithMath;

// @ts-expect-error — 'assumed' variant forbids math
const assumedWithMath: Resolved<number> = {
  value: 100,
  source: 'assumed',
  math: { formula: '100', inputs: [] },
};
void assumedWithMath;

// 3. unknown SourceRef kind ('receipt')
const badSourceRef: SourceRef = {
  // @ts-expect-error — unknown SourceRef kind
  kind: 'receipt',
  id: '01939b9a-0000-7000-8000-000000000099',
};
void badSourceRef;

// 3b. 'user' is NOT a valid SourceRef kind (user-entered values are 'fact' or 'override')
const userKindSourceRef: SourceRef = {
  // @ts-expect-error — no 'user' SourceRef kind; use 'fact' or 'override'
  kind: 'user',
  id: '01939b9a-0000-7000-8000-000000000098',
};
void userKindSourceRef;

// 4. bad source string on Resolved<T>
const badResolvedSource: Resolved<number> = {
  value: 100,
  // @ts-expect-error — invalid source discriminator
  source: 'guessed',
};
void badResolvedSource;
