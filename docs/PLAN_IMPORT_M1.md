# PLAN · IMPORT M1 (`@import`) — Clearpath statement import (rev 2: TypeScript / Tauri 2)

> Rev 2 (2026-12-06): stack change. Rev 1 (Python 3.12) is void except the fixture generator.

## Idea
Get real bank/card statements into Clearpath as clean facts, then derive meaning (merchant, category, transfers, recurring) on top. The pipeline runs **on the phone too** (Android, Tauri 2) and on desktop. Tryable build for this lane = a Node CLI over the same TS package that imports fixture files and prints a review report. Core/UX wire the package into the app.

## Owner's words (verbatim)
- Lane seed: "OFX/QFX + CSV mapping wizard, dedupe, soft reconcile, transfer matching, merchant normalization, rules categorizer, recurring/income/debt-payment detection, synthetic statement generator (shared fixtures). M1–M2."
- Go-signal (Crunch): "Pick your lean and go"
- Stack change (relayed by hub, ~10:43–10:44 PM ET Dec 5): "i would want full mobile funtioanlity" · "android"

## Decided
- Pipeline = TypeScript package `packages/importer/` (vitest), matching `@spend-insights` layout (`packages/insights/`). Core logic is **platform-free**: no `node:*`, no DOM-only APIs, input is `string | Uint8Array`, so the same code runs in the Tauri webview on Android and desktop. Node-only code lives in `packages/importer/cli/` and tests.
- Python only for the synthetic statement generator (`tools/synth/`, fixtures).
- CSV mapping ships in M1 alongside OFX/QFX.
- Money = integer cents, signed (negative = outflow); dates = ISO `YYYY-MM-DD`. Same convention as `InsightTxn` (docs/plans/PLAN_spend-insights-v1.md:27).
- Facts-only: store raw txns + user overrides; category / transfer pair / recurring series are derived on read.
- Overlord boundary ruling: `@import` owns merchant normalization, rules categorizer (+ "always" learned rules), recurring/subscription series detection. `@spend-insights` consumes `categoryId` + `RecurringSeries` and owns insights math only.
- Schema comes from `@core-2`. Core hasn't published it yet, so `packages/importer/src/types.ts` defines local types behind a `LedgerStore` interface. That's a **workaround** with follow-ups IMPORT-STORE-SWAP + IMPORT-SCHEMA-ADAPT.
- (auto) Contract from `@core-2` B0 (docs/PLAN_CORE_M0_SPIKE.md:38-54): `@clearpath/contract` exports `Resolved<T>` + `SourceRef`. Until it merges, `packages/importer/src/contract-local.ts` copies the exact shape, including optional `label?: string` on Resolved (discriminated union: `derived` without `math` fails to compile). **Workaround** → IMPORT-CONTRACT-SWAP (replace with `import ... from '@clearpath/contract'` and delete the file when Core pings the hash).
- (auto) Importer IDs (statement, txn, balance, account) = UUIDv7 strings, so they're valid `SourceRef.id`.
- (auto) Use of Resolved in import: raw facts stay plain types. Derived per-txn outputs that the UI shows return `Resolved`: `categoryOf(txn)` → `source:'user'` + `from:[{kind:'override',id}]` for overrides; else `source:'derived'` + `math:{formula:'rule <ruleId>: <pattern>', inputs:[]}` + `from:[{kind:'txn',id}]`. Reconcile gap = `derived` (opening + Σtxns − closing). `RecurringSeries` stays plain (SI wraps it); `charges[].txnId` doubles as SourceRef.
- (auto) Workspace root (`package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`) is owned by `@core-2`. Import never creates or edits root files. If B0 hasn't merged when block B starts, `packages/importer` gets its own package.json/tsconfig/vitest and joins the workspace once B0 lands (part of IMPORT-CONTRACT-SWAP).
- Primitives checked: `vs --help`, `vs profiles`, repo tree (no app code yet; `@spend-insights` plan defines `InsightTxn`/`RecurringSeries` locally), docs/PLAN_CORE_M0_SPIKE.md (no schema yet). Libraries: hand-written OFX SGML/XML parser (small, no deps); CSV via `papaparse` (MIT, works in browser + Node) or hand parser. No runtime network.

## Published contract (for SI-ADAPT and @engine) — `packages/importer/src/types.ts`
```ts
export type Cadence = 'weekly' | 'biweekly' | 'monthly' | 'quarterly' | 'yearly';
export type SeriesKind = 'subscription' | 'bill' | 'income' | 'debt_payment';
export interface SeriesCharge { txnId: string; date: string; amountCents: number } // signed, neg = outflow
export interface RecurringSeries {
  id: string;                  // stable: hash(accountId, merchantKey, cadence)
  merchant: string;            // display name, normalized ("Netflix")
  merchantKey: string;         // normalized key used for matching ("netflix")
  accountId: string;
  cadence: Cadence;
  kind: SeriesKind;
  categoryId: string | null;
  charges: SeriesCharge[];     // ascending by date
  typicalAmountCents: number;  // median of charges
  nextExpectedDate: string;    // ISO
  confidence: number;          // 0..1
}
```
This is a superset of `@spend-insights`' `{merchant, cadence, charges[]}`: it adds `biweekly`/`quarterly` cadences and the extra fields. `amountCents` signs match `InsightTxn`.

## Plan (order + done-check)

| Block | Touches | Clashes with | Kind |
|---|---|---|---|
| A. Synthetic statement generator (Python) | `tools/synth/`, `fixtures/statements/` | none | Root cause |
| B. Parsers: OFX/QFX + CSV mapping profiles (TS) | `packages/importer/src/parse/` | none | Root cause |
| C. LedgerStore + dedupe + soft reconcile (TS) | `src/ledger.ts`, `dedupe.ts`, `reconcile.ts`, `types.ts` | `@core-2` schema/storage | **Workaround** → IMPORT-STORE-SWAP, IMPORT-SCHEMA-ADAPT, IMPORT-CONTRACT-SWAP |
| D. Merchant normalization + rules/learned categorizer (TS) | `src/merchant.ts`, `categorize.ts`, `rules/default.json` | `@spend-insights` (consumer only) | Root cause |
| E. Transfers + recurring/income/debt-payment detection (TS) | `src/transfers.ts`, `detect.ts` | `@spend-insights` SI-ADAPT, `@engine` (consumers) | Root cause |
| F. CLI (tryable build) | `packages/importer/cli/` | none | Root cause |

**A. Synthetic generator (Python, `tools/synth/`).** Seeded; emits OFX (SGML 1.x + XML 2.x), QFX, 3 CSV dialects (generic amount, generic debit/credit, one card export with positive charges + unknown header to exercise invert and the wizard) + `truth.json` (expected categories, transfer pairs, recurring series, income, debt payments, duplicates, overlapping statement window, one non-reconciling statement, one deferred-interest promo card). Done: `python -I tools/synth --seed 1 --out fixtures/statements` deterministic (byte-identical twice); fixtures committed.

**B. Parsers.** OFX/QFX (SGML 1.x unclosed tags + XML 2.x; .qfx same) → `RawTxn {accountId, date, amountCents, payee, memo, fitid?}` from DTPOSTED/TRNAMT/FITID/NAME/MEMO + balance snapshots. CSV = **header-signature profiles, not guessing**: built-ins `date,desc,amount` and `date,desc,debit,credit`; user profiles {date_format, skip_rows, column map, invert}. Unknown header → `MappingProposal` for the UI wizard, saved as a user profile once confirmed. Per-format `invert` flag flips cards that export charges as positive. **No bank-specific profiles until the owner names their banks.** Done: vitest parses every fixture; amounts exact; unknown-header CSV proposal round-trips once confirmed; `grep -r "from 'node:" packages/importer/src` empty.

**C. LedgerStore + dedupe + reconcile.** `LedgerStore` interface; M1 impls: in-memory (core, used on device until Core lands) + `node:sqlite` (CLI/tests only, under `cli/`). Dedupe in 3 layers: (a) file sha256 per account, so re-importing the same file is a no-op; (b) OFX key `fitid:`+FITID; (c) else hash(account|date|cents|desc_norm|n), n = occurrence count of that tuple within the file, so two real identical charges both land and overlapping exports don't double. Unique (accountId, dedupeKey). `desc_norm` = uppercase, collapse whitespace, strip `#1234`/long digit runs. Each import records rows_seen/new/dup for the report. Soft reconcile: opening + sum ≠ closing → batch `unverified` + review item with gap. Done: importing every fixture twice adds 0 rows the second time; bad statement is `unverified` with the right gap; truth duplicates match.

**D. Merchant + categorizer.** Strip processor prefixes (`SQ *`, `TST*`, `PAYPAL *`), store numbers, city/state tails, `POS`/`DEBIT` noise → `merchantKey` + display name. Order: user override > "always" learned merchant rule > default rules > `null`. Derived on read. Done: ≥95% of truth categories with default rules; confirming one txn with "always" re-categorizes that merchant's other txns.

**E. Transfers + detection.** Transfer pair: opposite amounts across two user accounts within ±3 days; card payment from checking = `debt_payment`. Recurring: same `merchantKey`, amount within ±10%, cadence fit, ≥3 hits (yearly ≥2), emits `RecurringSeries` above. Income = recurring inflow. **Exclude the card-side inflow leg of a debt payment** from recurring/income: it's the transfer pair's other side, and truth.json doesn't list it (A review medium, rn-0f1fca6efb2e). Done: precision and recall ≥0.95 vs `truth.json` for transfers and recurring, printed by the test.

**F. CLI.** `npx tsx packages/importer/cli synth|import <files…> --db <path>|review --db <path>` (synth shells to Python). Review prints unverified batches, unknown CSV mappings, uncategorized merchants, transfers, recurring series. Done: clean checkout → `pnpm i` → synth → import → review runs end-to-end; README "Try the importer".

## Repo hygiene (repo is PUBLIC)
Synthetic fixtures only. `.gitignore`: `*.db *.ofx *.qfx *.csv *.pdf` with `!fixtures/**` exceptions.

## Credits
Dedupe layering, desc_norm and CSV profile rules adopted from `@ingest`'s docs/PLAN_INGEST.md (Ingest Buddy).

## Which lead
`@import` Import Lead `rn-5f8b3825306d`. Sizing: A+B / C+D / E+F workers; reviewer PASS per unit (`vs verdict`) before merge.

## Out of scope (M1)
PDF statements, UI wizard screens (`@ux`), encryption/storage/Tauri plugin wiring (`@core-2`), insights math (`@spend-insights`), engine math (`@engine`), ML, network, multi-currency.

## Attribution
No parity/plugin-inspired features. Library credits in CREDITS.md if used: "Uses Papa Parse by Rick Olson (mholt/PapaParse)".
