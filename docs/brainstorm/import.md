# Brainstorm Summary · IMPORT (`import`)

> Rolling team brief (< ~5k tokens). Updated on every decision.

## Who's here
- Brainstorm: Import
- Lead: Import Lead
- Workers: 1

## Done when
- Tryable build: `npx tsx packages/importer/cli synth|import|review` runs end-to-end on shared fixtures (OFX/QFX/CSV in, deduped + reconciled ledger, categories/transfers/recurring report out), all blocks of docs/PLAN_IMPORT_M1.md PASS + merged.

## Decided
- 2026-12-06 (auto): Core contract landed (07a1117). B rebases onto main and imports @clearpath/contract directly; no local copy; IMPORT-CONTRACT-SWAP closes inside B.
- 2026-12-06 (auto, Crunch): CSV mapping ships in M1 alongside OFX/QFX.
- 2026-12-06 (auto): Order = synth fixtures → parsers → ledger/dedupe/reconcile → merchant/categorizer → transfers/detection → CLI. Plan: docs/PLAN_IMPORT_M1.md.
- 2026-12-06 (auto): `@import` owns pipeline; `@core-2` owns storage/schema. Local types + `LedgerStore` are a workaround → IMPORT-STORE-SWAP, IMPORT-SCHEMA-ADAPT, IMPORT-CONTRACT-SWAP (local Resolved copy until @clearpath/contract).
- 2026-12-06 (hub, stack change; owner "i would want full mobile funtioanlity", "android"): pipeline = platform-free TS in `packages/importer/` (Tauri 2, runs on Android); Python only for `tools/synth/`. Plan rev 2.
- 2026-12-06 (Overlord ruling): @import owns merchant normalization, categorizer (+ "always" rules), recurring detection; @spend-insights consumes. `RecurringSeries` shape published in plan rev 2 (a superset of the SI shape).
- 2026-12-06 (auto): `@ingest` is a duplicate of `@import`; flagged to hub (RiffBot) to merge.

## Open
- On merge of packages/importer/src/types.ts to main: Buddy pings Spend Insights lead rn-25b5bd8cd30e with the hash (SI-ADAPT waits on it).
- IMPORT-STORE-SWAP once `@core-2` publishes storage API.
- M2: PDF statements, UI wizard screens (with Core/UX).

## In flight
- PLAN_IMPORT_M1 rev 2 → Import Lead rn-5f8b3825306d. Running: Imp1 rn-fe4722da56bb (A synth, wt import-a-synth), Imp2 rn-184de1aa1479 (B parsers, wt import-b-parse). Plan file still uncommitted in main; worktrees at f7d89c4.
