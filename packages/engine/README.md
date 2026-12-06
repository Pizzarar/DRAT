# `@clearpath/engine`

Clearpath's pure, deterministic TypeScript math core. Given debts, dated transactions, savings/expense inputs, and a monthly plan, it returns a month-by-month ledger, strategy comparisons, goal-solver answers, and ranked questions for uncertain assumptions.

**A calculator, not advice:** the user chooses the strategy or goal, and the engine computes the exact ledger and shows where every number came from.

- **Pure & portable:** zero runtime dependencies (shares only types and `Resolved<T>` constructors with `@clearpath/contract`), no I/O, no `Date.now()`, no locale formatting, no randomness. Runs identically on desktop and mobile.
- **JSON in, JSON out:** all inputs and outputs are plain JSON-serialisable values (strings, safe integers, booleans, `null`, arrays, plain objects).

## Public API

All public functions and types are exported from `@clearpath/engine` (`src/index.ts`):

| Export | Purpose |
|---|---|
| `simulate(input, plan, opts?)` | Monthly simulator: posts cycle interest, fees, dated transactions, waterfall payments, deferred back interest, and per-debt/overall `Resolved` totals (600-month default cap). |
| `runStrategy(input, plan)` | Runs `simulate` with the promo-cliff guard, prioritizing deferred-interest promos ahead of their cliff when doing so strictly lowers total interest (including back interest). |
| `planPayoff(input, plan)` | Runs the plan's strategy (with promo guard) alongside guarded `avalanche` and `snowball` summaries plus `compare.interestDeltaCents`. |
| `leastInterest(input, plan)` | Evaluates `avalanche`, `snowball`, and `cashflow` (each with promo guard) and returns the strategy with the lowest total interest (ties → `avalanche`; capped runs rank last). |
| `freeCashSoonest(input, plan)` | Picks the strategy whose first debt payoff occurs earliest (ties → larger freed minimum payment, uncapped before capped, then lower total interest). |
| `payoffByDate(input, plan, targetMonth, opts?)` | Binary-searches whole cents for the minimum monthly budget that pays off every debt by `targetMonth` with all minimums covered (`budget - 1¢` misses). |
| `saveByDate(input, plan, targetCents, targetMonth, opts?)` | Binary-searches whole cents for the minimum monthly budget under the waterfall whose ending savings at `targetMonth` reaches `targetCents`, plus implied monthly deposit. |
| `findAsks(input, plan, opts?)` | Sensitivity analysis over `assumed` values with `range`: emits ranked `Ask` items only when varying `lo..hi` flips the best strategy, shifts payoff by `> 1` month, or moves total interest by `≥ $25.00`. |
| `unknownApr()` | Standard `assumed` APR (`24.00%`, range `10.00%–36.00%`) for cards without a statement APR on file. |
| `cycleInterest(args)` | Single-cycle interest calculator: average daily balance (ADB) when dated transactions exist in the month, else constant opening balance (`balance × APR ÷ 365 × days`). |
| `stated` / `userSet` / `assumed` / `derived` | Thin adapters over `@clearpath/contract` constructors that preserve de-duplicated `SourceRef` provenance unions and enforce non-empty formulas. |
| `divHalfEven` / `roundHalfEven` / `applyBps` / `sumCents` | Exact integer money/rate arithmetic primitives using `BigInt` half-even rounding. |

## Conventions

1. **Integer cents & basis points:**
   - Money (`Cents`) is an integer number of cents (`$1,234.56` → `123456`), validated with `Number.isSafeInteger`.
   - Rates (`Bps`) are integer basis points (`1 bp = 0.01%`, so `24.00%` APR → `2400`).
2. **Half-even rounding once per posting:**
   - Division is performed in `BigInt` via `divHalfEven(num, den)` using banker's rounding (exact `.5` ties round to the nearest even cent) so floating-point drift can never push a value across a half-cent boundary. Rounding occurs once per posting (monthly interest, balance-transfer fee, minimum payment, monthly savings interest).
3. **Interest basis (`APR / 365`):**
   - Daily periodic rate is `APR / 365` in all years (leap Februaries have `29` days).
   - Cycles with dated transactions use **average daily balance** (`Σ max(0, dailyBalance) × APR ÷ 365`).
   - Cycles without dated transactions use `openingBalance × APR ÷ 365 × daysInMonth`. Cycles at or before `input.actualsThroughMonth` record an `assumed` balance-basis input (`range: { lo: max(0, opening - payment), hi: opening }`) so `findAsks` can evaluate missing historical transactions in closed form; future cycles are projections (`derived`).
4. **Monthly waterfall & promos:**
   - Each month allocates budget in strict order: **minimum payments** → **emergency-fund floor** (defaults to `1 × monthlyExpenses` tagged `assumed`, or `$0`) → **promo-cliff guard targets** → **strategy extra payments** (`avalanche` default) → **post-payoff savings**.
   - `deferred` promos charge `0%` during `startMonth..endMonth` while accruing monthly shadow interest at the debt's standard APR; if closing balance at `endMonth` after payment is `> 0`, all accrued shadow interest posts as back interest. `zero` and `reduced` promos never post back interest.
5. **`Resolved<T>` & Show-the-math rule:**
   - Every `Resolved<T>` carries `{ value, source: "statement" | "user" | "derived" | "assumed", label?, range?, from?, math? }`.
   - **Compile-time invariant:** every `derived` value MUST carry `math: { formula, inputs }` (enforced by `@clearpath/contract`'s discriminated union), and non-derived values never carry `math`.
   - `statement` and `user` values carry `from: SourceRef[]` (`kind` in `statement | txn | balance | account | override | fact`, UUIDv7 `id`). Uncertain `assumed` values carry `range: { lo, hi }`.

## Running Tests & Demo CLI

From the workspace root:

```bash
corepack pnpm install --frozen-lockfile
corepack pnpm -r typecheck
corepack pnpm -r test
corepack pnpm --filter @clearpath/engine demo fixtures/promo-cliff.json
```

Or from `packages/engine`:

```bash
corepack pnpm test
corepack pnpm demo fixtures/promo-cliff.json
corepack pnpm demo fixtures/plain-cards.json --all
corepack pnpm demo fixtures/promo-cliff.json --math
npm run demo -- fixtures/missing-apr.json
```

CLI flags:
- `--all`: print every simulated month in the ledger table (default caps display at 24 rows with an `… N more months …` summary line).
- `--math`: print the depth-limited Show-the-math provenance tree for total interest.
- `--math-depth <n>`: set maximum expansion depth when `--math` is passed (default `4`).

Relative `<fixture.json>` paths resolve against `process.cwd()` first and fall back to `INIT_CWD`, so paths relative to the caller's shell work even when invoked via `pnpm --filter` or `npm --prefix`.

## Demo Fixture Format

Fixtures are plain JSON files matching `DemoFixture` (`demo/report.ts`):

```json
{
  "name": "Fixture title",
  "input": {
    "startMonth": "2027-01",
    "debts": [
      {
        "id": "visa",
        "name": "Visa",
        "balance": {
          "value": 350000,
          "source": "statement",
          "label": "Visa balance",
          "from": [{ "kind": "balance", "id": "01938a2b-0000-7000-8000-000000000101" }]
        },
        "apr": {
          "value": 2400,
          "source": "assumed",
          "range": { "lo": 1000, "hi": 3600 },
          "label": "APR not on file — assumed typical card rate"
        },
        "minPayment": { "kind": "fixed", "amountCents": 8500 }
      }
    ],
    "savingsStart": {
      "value": 20000,
      "source": "statement",
      "label": "Savings at start",
      "from": [{ "kind": "balance", "id": "01938a2b-0000-7000-8000-000000000106" }]
    },
    "monthlyExpenses": {
      "value": 100000,
      "source": "assumed",
      "range": { "lo": 50000, "hi": 220000 },
      "label": "Monthly living expenses (estimate)"
    }
  },
  "plan": {
    "monthlyBudget": {
      "value": 65000,
      "source": "user",
      "label": "Monthly budget",
      "from": [{ "kind": "override", "id": "01938a2b-0000-7000-8000-000000000107" }]
    },
    "strategy": "avalanche"
  },
  "goals": {
    "payoffBy": "2027-10",
    "saveBy": { "targetCents": 250000, "month": "2028-06" }
  }
}
```

Bundled fixtures in `packages/engine/fixtures/`:
- `plain-cards.json`: 3 debts with no promos where `avalanche` saves `$422.62` over `snowball` across 29 months (demonstrates 24-row truncation and zero asks).
- `promo-cliff.json`: a deferred-interest store promo whose `2027-06` cliff unguarded `avalanche` would miss ($547.77 guarded vs $912.84 unguarded), paired with an `$800.00` unfunded emergency-fund floor and an assumed `monthlyExpenses` range that triggers a ranked ask.
- `missing-apr.json`: `unknownApr()` on both an `$8,000.00` Visa and a `$150.00` store card — ranks the Visa APR ask first (`$1,614.76` impact) and stays silent on the tiny card.
