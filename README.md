# DRAT — Clearpath

pnpm monorepo (`pnpm-workspace.yaml`: `packages/*`, `app`):

- `packages/contract` (`@clearpath/contract`) — shared `Resolved<T>`, `SourceRef`, and RPC envelope types (see `docs/CONTRACT.md`)
- `packages/engine` — pure TypeScript math engine
- `packages/insights` — spending insights
- `packages/ui` — UX Svelte UI package (covered by `packages/*`; no separate workspace glob needed)
- `app` — Tauri 2 desktop + Android shell
