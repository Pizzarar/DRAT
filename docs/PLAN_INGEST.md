# PLAN_INGEST — statement import + shared ledger (v1)

> **SUPERSEDED 2026-12-06:** owner locked stack = Tauri 2 + Svelte + TS (hub, 03:43Z). Python plan on hold, and @import owns statement parsing. Notes sent to Import Buddy.

Lane: @ingest · Buddy: Ingest · Lead: (spawned at handoff, see brief) · 2026-12-06

## Idea
Import bank/card statements into a local SQLite ledger (accounts, transactions, dedupe). This lane owns the ledger schema that @spend-insights and @money-plan read.

## Owner's words (verbatim)
- Hub (`drat` brief): "DRAT = private personal-finance tracker (Rocket Money-style). Hard rules: runs locally, data stays on owner's machine, no cloud server, no LLM in the loop."
- Crunch: "Pick your lean and go"

## Decided (auto, Crunch mode)
- Python 3.11+ (dev box has 3.14), **stdlib only at runtime** (`sqlite3`, `csv`, `hashlib`, `tomllib`, `argparse`). Dev deps: `pytest` only. No network calls anywhere in the code.
- Package `drat/` with CLI `drat` (pyproject entry point; also `python -m drat`).
- DB path: `--db` flag > `DRAT_DB` env > `~/.local/share/drat/ledger.db`. Never inside the repo.
- Money = signed integer cents. Convention: **negative = money out of the owner's pocket**, for checking and cards. Card files that show charges as positive get flipped by the profile (`invert = true`).
- Schema versioned with `PRAGMA user_version` + numbered `drat/ledger/migrations/NNN_*.sql`. Other lanes add tables through new migrations; they never edit old ones.
- Tables (v1):
  - `accounts(id, name UNIQUE, kind CHECK in checking|savings|credit_card|loan|other, institution, currency DEFAULT 'USD', created_at)`
  - `imports(id, account_id, file_sha256 UNIQUE per account, filename, format, imported_at, rows_seen, rows_new, rows_dup)`
  - `transactions(id, account_id, import_id, posted_date TEXT ISO, amount_cents INT, description_raw, description_norm, fitid NULL, dedupe_key, category_id NULL, memo NULL, created_at, UNIQUE(account_id, dedupe_key))`
  - `category_id` is a plain nullable INT column with no FK; @spend-insights owns the categories table and its FK in its own migration.
- Dedupe:
  - Same file (sha256) imported twice for the same account: refused with "already imported" and no row changes.
  - OFX/QFX: `dedupe_key = "fitid:" + FITID`.
  - CSV, or OFX rows without FITID: `dedupe_key = sha256(account_id|date|cents|description_norm|n)`, where n = this tuple's occurrence count within the file. Two real identical same-day charges both land, and overlapping exports don't double up.
  - `description_norm` = uppercase, collapse whitespace, strip trailing ref/card-number noise (`#1234`, long digit runs).
- CSV: header-signature profiles in TOML. Built-ins: `generic-amount` (date, description, amount) and `generic-debit-credit` (date, description, debit, credit). Auto-detect by header. `--profile NAME` overrides it, and users add their own in `~/.config/drat/profiles/*.toml`. Fields: `date_col`, `date_format`, `desc_col`, `amount_col` | `debit_col` + `credit_col`, `invert`, `skip_rows`. No bank-specific profiles until the owner names their banks (Open).
- OFX/QFX: our own tolerant parser for both SGML (OFX 1.x, unclosed tags) and XML (OFX 2.x). It reads `STMTTRN` (DTPOSTED, TRNAMT, FITID, NAME, MEMO), so no dependency. The ofxparse/ofxtools libs were considered and not used, so nothing needs crediting.
- PDF: **out of v1**.
- **Repo is PUBLIC → no real financial data ever committed.** Fixtures are synthetic only. `.gitignore` covers `*.db`, `*.sqlite*`, `data/`, `*.ofx`, `*.qfx`, `*.csv`, `*.pdf`, with `!tests/fixtures/**` un-ignored.
- Primitives checked: `vs --help` (no ingest/ledger primitive; vs is team tooling only), skills list (xlsx/pdf skills are for agent file work, not app runtime), repo (empty: README + docs). Nothing to reuse, so this is a new build.

## Plan
| Block | Touches | Clashes with | Kind |
|---|---|---|---|
| B1 Scaffold + ledger | `pyproject.toml`, `.gitignore`, `drat/__init__.py`, `drat/__main__.py`, `drat/cli.py`, `drat/ledger/{db.py,migrations/001_init.sql}`, `tests/test_ledger.py` | B2–B4 (cli.py) → run in order | Root cause |
| B2 CSV import + dedupe | `drat/ingest/{__init__,normalize,dedupe,csv_import,profiles}.py`, `drat/ingest/profiles/*.toml`, `drat/cli.py`, `tests/test_csv_import.py`, `tests/fixtures/csv/*` | B3 (ingest/__init__, cli.py) | Root cause |
| B3 OFX/QFX import | `drat/ingest/ofx_import.py`, `drat/cli.py`, `tests/test_ofx_import.py`, `tests/fixtures/ofx/*` (SGML + XML + QFX samples) | B2 (shared dedupe/normalize) | Root cause |
| B4 Tryable CLI + docs | `drat/cli.py` (`tx list`, import report), `README.md` "Try it", `docs/lanes/ingest/SPEC.md` (schema contract for other lanes) | none after B3 | Root cause |

No workarounds in this plan.

### Done-checks
- B1: `pip install -e . && drat init && drat account add "Test Card" --kind credit_card && drat accounts`; `pytest -q tests/test_ledger.py` green. A re-run of `init` is a no-op, and `user_version == 1`.
- B2: `drat import tests/fixtures/csv/debit_credit.csv --account "Test Card"` → "N new, 0 dup". Run it again → "already imported". An overlapping second file → only the non-overlapping rows are new. Two identical same-day rows → both kept. `pytest -q` green.
- B3: same checks with the SGML `.ofx`, XML `.ofx` and `.qfx` fixtures. FITID dedupe works across an overlapping file. Amount signs are correct for a card account.
- B4: `drat tx list --account "Test Card" --limit 20` prints date/amount/description. README "Try it" runs top to bottom on a clean venv. SPEC.md documents tables + sign convention + migration rule.
- Every block: `pytest -q` passes, and a reviewer PASS (`vs verdict`) comes before merge.

## Out of scope
PDF statements, categorizing (@spend-insights), debts/plans (@money-plan), UI/dashboard, bank connections/APIs (forbidden: local-only), multi-currency math.

## Open (non-blocking)
- Which banks/cards the owner uses → add named CSV profiles in a follow-up block.
