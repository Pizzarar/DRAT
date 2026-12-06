# Brainstorm Summary · IMPORT (`import`)

> Rolling team brief (< ~5k tokens). Updated on every decision.

## Who's here
- Brainstorm: Import
- Lead: Import Lead
- Workers: 0

## Done when
- Tryable build: `python -m clearpath.importer synth|import|review` runs end-to-end on shared fixtures (OFX/QFX/CSV in, deduped + reconciled ledger, categories/transfers/recurring report out), all blocks of docs/PLAN_IMPORT_M1.md PASS + merged.

## Decided
- 2026-12-06 (auto, Crunch): CSV mapping ships in M1 alongside OFX/QFX.
- 2026-12-06 (auto): Order = synth fixtures → parsers → ledger/dedupe/reconcile → merchant/categorizer → transfers/detection → CLI. Plan: docs/PLAN_IMPORT_M1.md.
- 2026-12-06 (auto): `@import` owns pipeline; `@core-2` owns storage/schema. Plain-SQLite `LedgerStore` is a workaround → follow-up IMPORT-STORE-SWAP.
- 2026-12-06 (auto): `@ingest` is a duplicate of `@import`; flagged to hub (RiffBot) to merge.

## Open
- IMPORT-STORE-SWAP once `@core-2` publishes storage API.
- M2: PDF statements, UI wizard screens (with Core/UX).

## In flight
- PLAN_IMPORT_M1 handed to @import lead (spawned 2026-12-06).
