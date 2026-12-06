# Clearpath Contract (`@clearpath/contract`)

Shared, platform-free TypeScript types and helpers used across Clearpath (`app`, `@engine`, `@import`, `@spend-insights`, `@ux`). Zero runtime dependencies.

## Ownership & Change Policy

- **Owner:** Core (`@core-2`) owns `packages/contract` and `docs/CONTRACT.md`.
- **Consumers:** Other lanes import contract types and helpers from `@clearpath/contract` instead of maintaining local copies.
- **Changes:** Other lanes propose additions or changes to Core rather than editing `@clearpath/contract` unilaterally.

## `Resolved<T>`

Every user-facing or engine-computed value carries provenance so Clearpath can show the math and rank uncertain assumptions:

```ts
type Resolved<T> =
  | {
      value: T;
      source: 'statement' | 'user' | 'assumed';
      range?: { lo: T; hi: T };
      from?: SourceRef[];
      math?: never;
    }
  | {
      value: T;
      source: 'derived';
      range?: { lo: T; hi: T };
      from?: SourceRef[];
      math: { formula: string; inputs: Resolved<unknown>[] };
    };
```

### Rules

1. **`'derived'` MUST carry `math`** (`{ formula, inputs }`). Omitting `math` on `{ source: 'derived' }` is a compile-time error.
2. **Non-derived variants (`'statement'`, `'user'`, `'assumed'`) forbid `math`** (`math?: never`).
3. **`'statement'` and `'user'` SHOULD carry `from[]`** pointing to the underlying `SourceRef` records.
4. **`range` is present only when uncertain** (`{ lo: T, hi: T }`), e.g. an assumed APR or estimated monthly figure so ask-ranking can test sensitivity at `lo`/`hi`.
5. **Exact optional properties:** Omit `from` and `range` keys when absent rather than setting them to `undefined` (`exactOptionalPropertyTypes: true`).

### Helpers & Guard

- `stated<T>(value, from?, range?)` -> `StatedResolved<T>`
- `userSet<T>(value, from?, range?)` -> `UserResolved<T>`
- `assumed<T>(value, from?, range?)` / `assumed<T>(value, range, from?)` -> `AssumedResolved<T>`
- `derived<T>(value, formula, inputs, range?, from?)` -> `DerivedResolved<T>`
- `isDerived(resolved)` -> type guard narrowing `Resolved<T>` to `DerivedResolved<T>`

## `SourceRef`

```ts
type SourceRefKind =
  | 'statement'
  | 'txn'
  | 'balance'
  | 'account'
  | 'override'
  | 'fact';

interface SourceRef {
  kind: SourceRefKind;
  id: string; // UUIDv7 string
}
```

- **Additive-only rule:** New `SourceRefKind` literals may be added as schema milestones land (M1+), but existing kinds are **never renamed or removed** so persisted facts and sync payloads remain forward/backward compatible.

## RPC Envelope

Webview code talks to the Tauri Rust host exclusively through a single `rpc(method, params)` command using a uniform request/response envelope:

```ts
interface RpcRequest<TParams = unknown, TMethod extends string = string> {
  method: TMethod;
  params: TParams;
}

type RpcResponse<TResult = unknown> =
  | { ok: true; result: TResult }
  | { ok: false; error: { code: string; message: string } };
```
