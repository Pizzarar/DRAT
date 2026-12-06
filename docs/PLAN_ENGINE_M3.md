# PLAN · ENGINE M3 (`@engine`)

Lane: `engine` · Squad: team-drat · Buddy: Engine · Lead: (spawned at handoff) · Mode: Crunch (auto)

## Idea
Clearpath's math core: a pure, deterministic TypeScript package that takes debts, income and a plan and returns a month-by-month ledger plus answers to goals. It's a calculator, not advice: the user picks the goal and the engine shows the math, including where every number came from.

## Owner's words (verbatim)
- Lane brief: "Pure-function math: Resolved[T] + source propagation, monthly simulator, avalanche/snowball/cash-flow/custom, deferred-interest promos, waterfall, goal solvers, ask-only-when-it-matters ranking. M3."
- 2026-12-06: "Pick your lean and go" (Crunch ON: act on lean end-to-end until tryable build).

## Decided
- **Language = TypeScript**, following the hub decision of 2026-12-06T03:43Z ("one TS codebase (Svelte + TS engine) via Tauri 2 desktop+mobile; Python only for tooling"). The engine runs unchanged on desktop and Android.
- **Package** `packages/engine/`: zero runtime dependencies, no I/O, no Date.now(), no randomness. Dev dependencies: typescript and vitest only. Core (`@core-2`) wires it into the shell/RPC later; Engine exposes plain functions with JSON-serialisable inputs and outputs, so the RPC contract can wrap them without change.
- **Money = integer cents** (`number`, safe up to 9e15). Rates are stored as APR in basis points (integer). Rounding is half-even, applied once per posting.
- **Interest (auto, my lean):** average daily balance (ADB) when dated transactions exist. Otherwise fall back to the starting balance × APR/365 × days in the cycle, tagged `source: "assumed"` so the ask-ranking can surface it.
- **Deferred-interest promos are first-class:** promo end date, accrued shadow interest, back-interest posted at the cliff if the balance is still > 0. Also handles 0% true-promos (no back interest) and balance-transfer fees.
- **`Resolved<T>`** = `{ value, source: "user"|"statement"|"derived"|"assumed", range?: [lo, hi], from: SourceRef[] }`. Derived outputs carry the union of their input refs, which is what "Show the math" displays.
- **Goals** (per hub ruling): least interest, free up monthly cash soonest, pay off by a date (required monthly amount), save X by a date. "Debt-free fastest" is dropped.
- **`@money-plan` folded into `@engine`** (Money Plan Buddy, 2026-12-06): that lane is not building in parallel. Its three carry-overs are taken:
  1. Waterfall order: minimums always first, then an emergency-fund floor (default 1 month of expenses, `source: "assumed"`, user-editable), then any extra to debt.
  2. Avalanche is the default and snowball a toggle. The result always includes the interest difference between them in dollars (`compare.interestDeltaCents`).
  3. Monthly amount: v1 accepts a manually entered amount (`source: "user"`). Later it's derived from the ledger (`source: "derived"`) once Import's detection lands; the engine accepts either through `Resolved<number>`.
- **Primitives checked:** `vs --help` (no math primitive, as expected), the VS MCP list, the skills list (none relevant), and the repo (only README + docs, no existing code). Nothing to reuse; the package is new.
- **Tryable build** for a pure engine = `npm run demo -- <fixture.json>`. It prints the monthly ledger table, each strategy's totals, the goal answers and the "asks" list. No UI; UX lanes consume it later.

## Plan (order · done-check)
| Block | Touches | Clashes with | Kind |
|---|---|---|---|
| E1 Scaffold + types: `packages/engine` (package.json, tsconfig strict, vitest), `money.ts` (cents, bps, half-even), `resolved.ts` (Resolved<T>, combine/propagate), `types.ts` (Debt, Promo, Income, Plan, MonthRow) | packages/engine/** , root package.json (workspaces) | `@core-2` scaffold of root package.json/workspaces: Engine only adds `packages/engine` to workspaces; if root doesn't exist yet, create a minimal one | Root cause |
| E2 Interest + promos: `interest.ts` (ADB + fallback with assumed tag), `promo.ts` (deferred shadow accrual, cliff, 0% true promo, BT fee) | packages/engine/src | none | Root cause |
| E3 Monthly simulator: `simulate(input, plan) -> { months: MonthRow[], totals }`, minimum-payment rules (fixed, % + interest, floor), payoff detection, 600-month cap, negative amortization flag | packages/engine/src | none | Root cause |
| E4 Strategies: avalanche, snowball, cash-flow (lowest balance/min-payment ratio first), custom order; promo-aware override (target a deferred promo before its cliff when the cliff interest > the avalanche gain) | packages/engine/src/strategies | none | Root cause |
| E5 Waterfall + goal solvers: monthly budget → minimums → emergency-fund floor → promo-cliff guard → strategy target (avalanche default) → savings; result includes `compare.interestDeltaCents` (avalanche vs snowball); solvers: leastInterest, freeCashSoonest, payoffByDate (binary search on monthly amount), saveByDate | packages/engine/src | none | Root cause |
| E6 Ask-only-when-it-matters: for each `assumed` input with a range, re-run at lo/hi; if the recommended strategy, payoff month (±1) or total interest (±$25 default) changes, emit an Ask ranked by impact in cents; otherwise stay silent | packages/engine/src/asks.ts | none | Root cause |
| E7 Demo CLI + fixtures: `npm run demo -- fixtures/*.json` (3 fixtures: plain cards, deferred-promo cliff, missing-APR → ask), README section | packages/engine/demo, fixtures | none | Root cause |

**Done-check (every block):** `cd packages/engine && npx tsc --noEmit && npx vitest run` green. Required tests:
- Hand-computed golden for a 1-card case: balance $1,000, APR 24%, $50/month, matching to the cent.
- Deferred promo: back-interest posts exactly at the cliff month if the balance is > 0 and is $0 if paid off in time.
- Avalanche ≤ snowball total interest on a fixture where they differ.
- payoffByDate returns the minimum amount: that amount meets the date and amount − $1 misses it.
- A property test: the sum of payments = starting balances + interest + fees − ending balances.
- Waterfall: with an unfunded EF floor, extra goes to savings until the floor is met and only then to debt.
- Asks: a missing APR on a tiny balance produces no ask; a missing APR on the largest balance produces an ask ranked first.

**Lane done when:** E1–E7 merged to main with reviewer PASS, and `npm run demo -- fixtures/promo-cliff.json` prints a ledger, the strategy comparison and the asks.

## Open
- None blocking. The RPC wrapping shape belongs to `@core-2` (they wrap Engine's pure functions).

## Out of scope
- UI, storage, import/parsing, categorization, the RPC server, and plan copy/text (that's `@money-plan`).
- Investment returns, tax, inflation. v1 savings = 0% or a flat user APY only.

## Merge gates
Branch `engine/<block>` per block or one branch `engine/m3`, as the lead decides. Reviewer PASS via `vs verdict` before merge to main. Suite = the done-check above.
