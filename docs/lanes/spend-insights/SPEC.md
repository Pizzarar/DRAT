# @spend-insights SPEC

Package: `packages/insights` (`@clearpath/insights`), pure TS, no I/O, no network, no LLM. Plan: docs/plans/PLAN_spend-insights-v1.md.

## On main
- v1 (SI-1..SI-5) e15b8b5; SI-HARDEN 5a6b987; SI-ADAPT-1 ff9aaa1 (imports Resolved/SourceRef from @clearpath/contract).
- API: spendByCategory, monthlySeries, topMerchants, overspendFlags(txns, month, caps{categoryId,capCents,factId}[]), reviewSubscriptions(RecurringSeries[], today), detectRecurring (fallback, WORKAROUND).
- SourceRef use: txn -> {kind:'txn'}, cap -> {kind:'fact'}, category correction -> {kind:'override'}. Every number is Resolved<T>; derived carries math.

## Open
- SI-ADAPT-2 (blocked): replace src/recurring-contract.ts with an import of @import's packages/importer/src/types.ts; delete detect.ts fallback.

## Merge gates (every unit)
- Review on a different provider family than the writer; `vs verdict` exit 0 on the exact tip.
- Overlord MERGE-GATE (2026-12-06): any branch touching a package.json commits a regenerated root pnpm-lock.yaml (`pnpm install --lockfile-only`) and passes `pnpm install --frozen-lockfile` at the repo root before merge. Every workspace package keeps a `typecheck` script (root `pnpm -r typecheck`).
- Done-check from root: `pnpm --filter @clearpath/insights test`, `typecheck`, `demo`.
- Merge is done by the Overlord while the main checkout holds other lanes' uncommitted files. No push (owner's call).
