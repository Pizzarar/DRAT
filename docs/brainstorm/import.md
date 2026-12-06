# Brainstorm Summary · IMPORT (`import`)

> Rolling team brief (< ~5k tokens). Updated on every decision.

## Who's here
- Brainstorm: Import
- Lead: Import Lead
- Workers: 0

## Done when
- Tryable build: `npx tsx packages/importer/cli synth|import|review` runs end-to-end on shared fixtures (OFX/QFX/CSV in, deduped + reconciled ledger, categories/transfers/recurring report out), all blocks of docs/PLAN_IMPORT_M1.md PASS + merged.

## Decided
- 2026-12-06 (auto): Core contract landed (07a1117). B rebases onto main and imports @clearpath/contract directly; no local copy; IMPORT-CONTRACT-SWAP closes inside B.
- 2026-12-06 (auto, Crunch): CSV mapping ships in M1 alongside OFX/QFX.
- 2026-12-06 (auto): Order = synth fixtures → parsers → ledger/dedupe/reconcile → merchant/categorizer → transfers/detection → CLI. Plan: docs/PLAN_IMPORT_M1.md.
- 2026-12-06 (auto): `@import` owns pipeline; `@core-2` owns storage/schema. Local types + `LedgerStore` are a workaround → IMPORT-STORE-SWAP, IMPORT-SCHEMA-ADAPT, IMPORT-CONTRACT-SWAP (local Resolved copy until @clearpath/contract).
- 2026-12-06 (hub, stack change; owner "i would want full mobile funtioanlity", "android"): pipeline = platform-free TS in `packages/importer/` (Tauri 2, runs on Android); Python only for `tools/synth/`. Plan rev 2.
- 2026-12-06 (Overlord ruling): @import owns merchant normalization, categorizer (+ "always" rules), recurring detection; @spend-insights consumes. `RecurringSeries` shape published in plan rev 2 (a superset of the SI shape).
- 2026-12-06 (auto): `@ingest` is a duplicate of `@import`; its dedupe/CSV-profile rules are adopted in plan rev 2. Merge awaits owner OK via hub (RiffBot rn-e8542edd8db0).
- 2026-12-06 (auto): Core contract adds optional `label?` on Resolved; importer IDs = UUIDv7; categoryOf + reconcile gap return Resolved; RecurringSeries stays plain. No root workspace edits beyond adding the package.
- 2026-12-06 (auto): block E excludes the card-side inflow leg of debt payments from recurring/income (A review medium).

## Open
- IMPORT-STORE-SWAP / IMPORT-SCHEMA-ADAPT once `@core-2` publishes storage API + schema v0.
- M2 idea: decimal-comma amounts (`1.234,56`) via a CSV profile `decimalSeparator` option; M1 rejects them loudly.
- IMPORT-SYNTH-NITS (A review low findings), lead-owned.
- CSV-created accounts need their type asked in the wizard → sent to @ux inbox.
- M2: PDF statements, UI wizard screens (with Core/UX).

## In flight
- Lead rn-5f8b3825306d; Buddy watch w-2e880819.
- SI-ADAPT-2 merged on main (7e102ca): @spend-insights consumes our RecurringSeries.
- A PASS, merged b977ec4 (nits → IMPORT-SYNTH-NITS).
- B PASS, merged b76ab99 (types.ts/RecurringSeries; IMPORT-CONTRACT-SWAP done; lows → IMPORT-PARSE-NITS). Hash forwarded to SI lead rn-25b5bd8cd30e.
- Synth realism PASS (IMPORT-SYNTH-NITS), merged a077a07, review Imp21 PASS 0/0/0.
- C PASS, merged e41372c (tip 9ca7e91), review Imp24 PASS 0/0/0 (multiset dedupe).
- D fix d008d8e (all 5 findings; 748/748, 0/14 FP, 0 splits, 179 tests) → re-review Imp26. Then F wires D.
- F cabc172: E wired (176 tests; e2e checks 36 transfers / 14 series); `--type acct=credit_card` for CSV-only accounts. Waits on D merge, then one review + clean-checkout try-it run.
- E PASS, merged a6b2d55 (tip eaec9d3), review Imp25 PASS 0/1/1 + delta PASS 0/0/0 (level model; SI hike test). Lows → IMPORT-DETECT-NITS.
