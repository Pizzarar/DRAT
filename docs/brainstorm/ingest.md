# Brainstorm Summary · INGEST (`ingest`)

> Rolling team brief (< ~5k tokens). Updated on every decision.

## Who's here
- Brainstorm: Ingest
- Lead: Ingest Lead · PLAN_INGEST
- Workers: 1

## Done when
- Owner can `drat import` a CSV or OFX/QFX statement into a local SQLite ledger with correct signs and no duplicates, list the transactions, and other lanes have a documented schema contract (docs/lanes/ingest/SPEC.md). Plan: docs/PLAN_INGEST.md B1–B4 all PASS.

## Decided
- 2026-12-06 (auto, Crunch): plan docs/PLAN_INGEST.md. Python, stdlib-only runtime, CLI `drat`. Signed int cents, negative = money out. Migrations via user_version. Dedupe: file sha256 + OFX FITID + CSV occurrence-indexed hash. CSV TOML header profiles (generic first). Own OFX parser (SGML + XML). No PDF in v1.
- 2026-12-06: Python plan superseded by hub stack ruling (Tauri 2 + Svelte + TS; @import owns parsing).
- Repo is PUBLIC on GitHub, so only synthetic fixtures go in; .gitignore blocks statements/DBs.

## Open
- Pending owner OK on `vs pin merge ingest import`; if merged, this lane closes into @import.
- Owner's actual banks/cards → named CSV profiles (follow-up block).
- needs-you: repo public vs private (owner setting).

## In flight
- Ingest Lead rn-acf10710e87e ON HOLD (Overlord). PLAN_INGEST superseded by TS stack. Language-agnostic notes (cents/sign, 3-layer dedupe, CSV profiles, OFX SGML+XML) sent to Import Buddy rn-ea297856d948.
