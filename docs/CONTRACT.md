# Clearpath Contract (`@clearpath/contract`)

Shared, platform-free TypeScript types and helpers used across Clearpath. Zero runtime dependencies.

## Ownership & Workspace Layout

- **Owner:** Core (`@core-2`) owns `packages/contract` and `docs/CONTRACT.md`. Other lanes import from `@clearpath/contract` and propose changes to Core rather than maintaining local copies.
- **Workspaces (`pnpm-workspace.yaml`):** `packages/*` and `app`.
  - `packages/contract` (`@clearpath/contract`) — shared contract types & helpers
  - `packages/engine` — pure math engine (`@engine`)
  - `packages/insights` — spending insights (`@spend-insights`)
  - `packages/ui` — UX screens & components (`@ux`; covered directly by `packages/*`, no extra workspace glob needed)
  - `app` — Tauri 2 desktop + Android shell (`@core-2`)

## `Resolved<T>`

Every user-facing or engine-computed value carries provenance so Clearpath can show the math and rank uncertain assumptions:

```ts
type Resolved<T> =
  | {
      value: T;
      source: 'statement' | 'user' | 'assumed';
      label?: string;
      range?: { lo: T; hi: T };
      from?: SourceRef[];
      math?: never;
    }
  | {
      value: T;
      source: 'derived';
      label?: string;
      range?: { lo: T; hi: T };
      from?: SourceRef[];
      math: { formula: string; inputs: Resolved<unknown>[] };
    };
```

### Rules

1. **`'derived'` MUST carry `math`** (`{ formula, inputs }`, where `inputs` is `Resolved<unknown>[]`). Omitting `math` on `{ source: 'derived' }` is a compile-time error.
2. **Non-derived variants (`'statement'`, `'user'`, `'assumed'`) forbid `math`** (`math?: never`).
3. **`'statement'` and `'user'` SHOULD carry `from[]`** pointing to the underlying `SourceRef` records.
4. **`range` is present only when uncertain** (`{ lo: T, hi: T }`), e.g. an assumed APR so ask-ranking can test sensitivity at `lo`/`hi`.
5. **`label` is optional on every variant** and names the **quantity** (e.g. `'APR'`, `'balance'`, `'monthly interest'`) for Show-the-math rendering — it is **not** a `SourceRef` display label.
6. **Exact optional properties:** Omit `label`, `from`, and `range` keys when absent rather than setting them to `undefined` (`exactOptionalPropertyTypes: true`).

### Helpers & Guard

Every helper accepts optional fields either positionally or via an options object (`ResolvedOptions<T> = { label?, range?, from? }`):

- `stated<T>(value, from?, range?, label?)` or `stated<T>(value, options)` -> `StatedResolved<T>`
- `userSet<T>(value, from?, range?, label?)` or `userSet<T>(value, options)` -> `UserResolved<T>`
- `assumed<T>(value, from?, range?, label?)`, `assumed<T>(value, range, from?, label?)`, or `assumed<T>(value, options)` -> `AssumedResolved<T>`
- `derived<T>(value, formula, inputs, range?, label?, from?)` or `derived<T>(value, formula, inputs, options)` -> `DerivedResolved<T>`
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

- **Exact kinds:** `statement | txn | balance | account | override | fact` (changes are additive-only via Core; existing kinds are never renamed or removed).
- **No `'user'` kind & no key form:** User-entered values are stored as `'fact'` rows (`{ kind: 'fact', id }`), and user corrections to derived values are `'override'` rows (`{ kind: 'override', id }`). There is **no** `'user'` `SourceRefKind` and no string key/slug form — `id` is always a UUIDv7 string.

## RPC Envelope

Webview code talks to the Tauri Rust host exclusively through a single `rpc(method, params)` command:

```ts
interface RpcRequest<TParams = unknown, TMethod extends string = string> {
  method: TMethod;
  params: TParams;
}

type RpcResponse<TResult = unknown> =
  | { ok: true; result: TResult }
  | { ok: false; error: { code: string; message: string } };
```
