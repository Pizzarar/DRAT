# PLAN · IMPORT M1 (`@import`) — Clearpath statement import

## Idea
Get real bank/card statements into Clearpath as clean facts, then derive meaning (categories, transfers, recurring) on top. Tryable build for this lane = a Python CLI that imports OFX/QFX/CSV files into a local ledger and prints a review report. Core's UI shell wires it in later.

## Owner's words (verbatim)
- Lane seed: "OFX/QFX + CSV mapping wizard, dedupe, soft reconcile, transfer matching, merchant normalization, rules categorizer, recurring/income/debt-payment detection, synthetic statement generator (shared fixtures). M1–M2."
- Go-signal (2026-12-06, Crunch mode): "Pick your lean and go"

## Decided
- CSV ships in M1 alongside OFX/QFX (many card issuers are CSV-only).
- Hub rulings apply (docs/brainstorm/drat.md): Python, no network, rules + learned-merchant categorizer only (no ML), reconcile failure = import as "unverified" + review item (never hard reject), facts-only (store raw txns + user overrides; category/transfer/recurring are derived on read).
- `@import` owns the import pipeline; `@core-2` owns storage/encryption/schema contract. `@ingest` is a pre-Clearpath duplicate of this lane — flagged to hub for merge into `@import`.
- Primitives checked: `vs --help`, `vs profiles`, repo (only README + docs; no code yet). No existing parser/fixture/categorizer code to reuse. Libraries: use `ofxtools` or a small hand parser for OFX/QFX (SGML + XML variants); stdlib `csv`. No network deps at runtime.

## Plan (order + done-check)
Package: `clearpath/importer/` (Python 3.12, pytest). Pure functions where possible; I/O at the edges.

| Block | Touches | Clashes with | Kind |
|---|---|---|---|
| A. Synthetic statement generator | `clearpath/importer/synth/`, `tests/fixtures/` | none | Root cause |
| B. Parsers: OFX/QFX + CSV with mapping profiles | `importer/parse_ofx.py`, `parse_csv.py`, `csv_profiles/` | none | Root cause |
| C. Ledger write + dedupe + soft reconcile | `importer/ledger.py`, `dedupe.py`, `reconcile.py` | `@core-2` schema/storage | **Workaround** (see below) |
| D. Merchant normalization + rules/learned categorizer | `importer/merchant.py`, `categorize.py`, `rules/default.yaml` | none | Root cause |
| E. Transfer pairing + recurring/income/debt-payment detection | `importer/transfers.py`, `detect.py` | `@engine` consumes outputs | Root cause |
| F. CLI (tryable build) | `importer/__main__.py` | none | Root cause |

**A. Synthetic generator.** Seeded generator emits OFX (SGML 1.x and XML 2.x), QFX, and 3 CSV dialects (Chase-like, Amex-like, generic; signs/dates/debit-credit columns differ) plus a `truth.json` (expected categories, transfer pairs, recurring series, income, debt payments, duplicates, overlapping statement window, one deliberately non-reconciling statement, one deferred-interest promo card). Done: `pytest tests/test_synth.py` deterministic for a fixed seed; shared fixtures committed under `tests/fixtures/`.

**B. Parsers.** OFX/QFX → normalized `RawTxn` (account, date, amount cents int, payee, memo, fitid?, balance snapshots). CSV: header sniffing + auto-map for known dialects; unknown CSV → a `MappingProposal` (column guesses + confidence) the UI wizard will confirm; confirmed mappings saved as per-institution profiles. Done: all synth files parse; amounts exact in integer cents; unknown-dialect CSV yields a proposal that round-trips once confirmed.

**C. Ledger + dedupe + reconcile.** Dedupe: FITID when present, else hash(account, date, amount, normalized payee, ordinal-within-day) so legitimate same-day duplicates survive. Overlapping imports insert nothing new. Soft reconcile: opening + sum ≠ closing → batch marked `unverified` + review item with the gap amount. Done: re-importing every fixture twice adds 0 rows; the bad statement is `unverified` with the correct gap; truth duplicates match.
- **Workaround:** writes to a plain local SQLite file behind a thin `LedgerStore` interface because `@core-2`'s encrypted store + schema contract don't exist yet. **Follow-up:** `vs task` IMPORT-STORE-SWAP — swap `LedgerStore` to Core's storage API once `@core-2` ships M0; schema mirrors whatever Core publishes.

**D. Merchant + categorizer.** Normalize payee strings (strip card-processor prefixes like `SQ *`, `TST*`, store numbers, city/state tails, `POS`/`DEBIT` noise). Categorizer order: user override > learned merchant rule (from user's past confirmations) > default rules file > `Uncategorized`. Derived on read, not stored. Done: ≥95% of synth truth categories correct with default rules; confirming one txn re-categorizes its merchant's other txns.

**E. Transfers + detection.** Transfer pair: opposite amounts across two user accounts within ±3 days (card payments from checking = debt payment). Recurring: same merchant, amount within tolerance, cadence weekly/biweekly/monthly/annual with ≥3 hits. Income: recurring inflows. Debt payment: outflow paired to a liability account or matching card-issuer payee. Done: precision/recall vs `truth.json` ≥ 0.95 for transfers and recurring; report printed in test output.

**F. CLI.** `python -m clearpath.importer import <files...> --db <path>`, `... review --db <path>` (unverified batches, unknown CSV mappings, uncategorized merchants, detected transfers/recurring), `... synth --seed N --out <dir>`. Done: from a clean checkout, `synth` then `import` then `review` runs end-to-end on fixtures and prints a sane report; README section "Try the importer".

## Which lead
`@import` lead (spawned by Buddy; Lead - Claude profile). Worker sizing: A+B one worker, C+D one worker, E+F one worker; reviewer PASS per unit before merge (`vs verdict`).

## Out of scope (M1)
PDF statements, UI wizard screens (`@ux`/Core shell), encryption/storage (`@core-2`), any ML, any network, engine math (`@engine`), multi-currency.

## Attribution
No parity/plugin-inspired features. If `ofxtools` is used: record in CREDITS.md "Uses ofxtools by csingley" (library credit).
