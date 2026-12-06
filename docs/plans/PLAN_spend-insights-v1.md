# PLAN · spend-insights v1 (`@spend-insights`)

## Idea
Pure-TS insights module for Clearpath: "where your money goes" rollups, top merchants, subscription review (price hikes, missed charges), overspend flags. Tryable as a CLI demo over synthetic data before Core/UX exist.

## Owner's words (verbatim)
- Lane brief: "Rule-based categorizing (no LLM), recurring/subscription detection, "where your money goes" reports and overspend flags. Reads the ledger."
- 2026-12-06 (Crunch): "Pick your lean and go"

## Decided
- (auto) Scope split: hub lane list gives merchant normalization, rules categorizer and recurring detection to `@import` (docs/brainstorm/import.md Open). This lane does NOT build those. It consumes their outputs (category_id, recurring series) and owns the analysis on top: rollups, top merchants, subscription review, overspend flags. Overlap flagged to Overlord.
- (auto) Stack per hub (docs/brainstorm/drat.md): TypeScript, pure functions, no I/O, no network, no LLM. Integer cents everywhere.
- (auto) Facts-only: insights are derived, never stored. Only user inputs persist (category caps), and those are owned by Core's schema later.
- (auto) Overspend flag: category spend this month > 1.25 × median of prior 3 full months (min $25 delta to avoid noise), OR over a user cap if set.
- (auto) Subscription review: given a recurring series (merchant, cadence, charges[]), flag price hike (latest > previous by >5% and ≥$1) and missed charge (no charge within cadence + grace: 5 d monthly, 2 d weekly, 15 d yearly).
- (auto) Fallback detector: until @import's recurring detection lands, ship a minimal in-module detector (same normalized merchant, cadence weekly/monthly/yearly, amount ±10%, ≥3 hits; yearly ≥2). WORKAROUND, replaced by follow-up task `SI-ADAPT` (switch to @import's series + Core facts).
- (auto) Output shape: every number returned (rollup totals, flag values, medians, annual sub cost) is `Resolved<T> = {value, source: 'statement'|'user'|'derived'|'assumed', math?: {formula: string, inputs: Resolved<any>[]}}` per @ux docs/PLAN_UX_M4.md:14. Define it locally in `src/resolved.ts`; @engine also names Resolved[T], so SI-ADAPT swaps to the shared type when Core/Engine publish it (WORKAROUND → SI-ADAPT).
- 2026-12-06 Overlord RULING (supersedes the @ux shape above): `Resolved<T> = {value: T, source: 'statement'|'user'|'derived'|'assumed', range?: {lo:T, hi:T}, from?: SourceRef[], math?: {formula: string, inputs: Resolved<unknown>[]}}`. 'derived' MUST carry math; 'statement'/'user' SHOULD carry from[] (txn ids); range only when uncertain. Defined locally in src/resolved.ts with exactly this shape until Core publishes it; SI-ADAPT switches the import.
- 2026-12-06 (auto) @import published RecurringSeries (docs/PLAN_IMPORT_M1.md:23-42). Copy `Cadence`, `SeriesKind`, `SeriesCharge`, `RecurringSeries` verbatim into src/recurring-contract.ts (exact names/fields). Fallback `detectRecurring` emits full `RecurringSeries` (kind best-effort: outflow→'subscription', inflow→'income'; confidence heuristic; typicalAmountCents = median; supports all 5 cadences). `reviewSubscriptions` takes RecurringSeries[]; grace: weekly 2d, biweekly 3d, monthly 5d, quarterly 10d, yearly 15d. SI-ADAPT = swap import to packages/importer/src/types.ts.
- 2026-12-06 (auto) Core (docs/PLAN_CORE_M0_SPIKE.md B0): Resolved<T>+SourceRef ship as `@clearpath/contract` (packages/contract); derived-without-math is a compile error. Core owns the pnpm-workspaces root. So: package name `@clearpath/insights`; do NOT add root package.json / pnpm-workspace.yaml; local resolved.ts mirrors the union so derived-without-math fails to compile (add a `@ts-expect-error` test). SI-ADAPT also swaps to `@clearpath/contract` when Core pings the hash.
- 2026-12-06 (auto) SourceRef = `{kind: 'statement'|'txn'|'balance'|'account'|'override'|'fact', id}` (docs/PLAN_CORE_M0_SPIKE.md:45). SI mapping: transaction amounts → `{kind:'txn', id: txn.id}`; user category caps → `{kind:'fact', id}` (cap input carries its fact id); a user category correction on a txn → `{kind:'override', id}`. Recurring series are derived (no ref kind): their numbers use source 'derived' + math with txn inputs. No `{kind:'user', key}` anywhere.
- Primitives checked: `vs --help` (no insights/report primitive), `vs spec`/`vs task` for @spend-insights (empty), skills list (dataviz only relevant for later UX charts; not used here). No existing code in repo (`git ls-files` = README.md only).

## Open
- Input contract with Core/@import: v1 defines a local `InsightTxn` type; `SI-ADAPT` maps Core facts to it once Core schema exists.
- Category correction "always" rule UX belongs to @import/@ux (Buddy lean: prompt with "always" pre-ticked); relayed, not built here.

## Blocks
| Block | Touches | Clashes with | Kind |
|---|---|---|---|
| SI-1 package scaffold: `packages/insights/` (package.json, tsconfig, vitest), types `InsightTxn {id, date ISO, amountCents signed (neg=outflow), accountId, merchant, categoryId\|null, isTransfer}` | packages/insights/* | Core repo layout (none yet; Core may move it, keep self-contained) | Root cause |
| SI-2 rollups: `spendByCategory(txns, month)`, `monthlySeries(txns, months)`, `topMerchants(txns, range, n)`; excludes transfers + inflows; uncategorized bucket | packages/insights/src/rollups.ts + tests | none | Root cause |
| SI-3 overspend flags: `overspendFlags(txns, month, caps?)` per Decided rule; each flag carries the math (this month, median, the 3 months, cap) for "Show the math" | src/flags.ts + tests | none | Root cause |
| SI-4 subscriptions: `RecurringSeries` type; `reviewSubscriptions(series, today)` (hike/missed/annual-cost); fallback `detectRecurring(txns)` | src/subscriptions.ts, src/detect.ts + tests | @import recurring detection (duplicate logic, see SI-ADAPT) | Root (review) / Workaround (detect → SI-ADAPT) |
| SI-5 tryable demo: `src/fixtures.ts` deterministic synthetic 6-month ledger (seeded), `npm run demo` prints a text report (by category, top merchants, flags with math, subscriptions) | src/fixtures.ts, src/demo.ts, README | @import synthetic generator (Python, later; ours is a small TS seed for tests) | Root cause |

Order: SI-1 → SI-2 → SI-3 → SI-4 → SI-5 (one branch, one PR is fine; small module).

## Done-check
- `cd packages/insights && npm ci && npm test` green (vitest; edge cases: empty month, month with no history, all-uncategorized, transfers excluded, refunds (positive amount on spend category) net against category, a price hike, a missed monthly charge, yearly series).
- `npm run typecheck` clean (tsc --noEmit, strict).
- `npm run demo` prints the report; paste output in PR body.
- Review gate: Review worker PASS on tip (`vs verdict`) before merge to main.

## Lead
Spend Insights lead (spawned by Buddy, lane has none). Model: Lead - Claude.

## Out of scope
Categorizer rules, merchant normalization, import/parsing (@import); storage/schema/RPC (@core); screens/charts (@ux); debt math (@engine); any network/LLM.

## Follow-ups
- `SI-ADAPT`: adapter from Core facts + @import recurring series to `InsightTxn`/`RecurringSeries`; delete fallback detector.

## SI-ADAPT split (2026-12-06, auto)
- SI-ADAPT-1 (now): Core contract landed main 07a1117 (docs/CONTRACT.md). Join the pnpm workspace (root `packages/*` already covers it; drop package-local lockfile, use root pins pnpm 12.26.0 / typescript ^7.0.2 / vitest ^5.1.2), depend on `@clearpath/contract` (workspace:*), delete local resolved.ts/SourceRef mirror, import from the contract. Done-check: `pnpm -r --filter @clearpath/insights test` + typecheck + demo green from root. Root cause.
- SI-ADAPT-2 (blocked): swap recurring-contract.ts for @import `packages/importer/src/types.ts` and delete fallback detector, when @import lands it.
