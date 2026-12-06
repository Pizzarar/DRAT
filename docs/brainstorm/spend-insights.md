# Brainstorm Summary · SPEND INSIGHTS (`spend-insights`)

> Rolling team brief (< ~5k tokens). Updated on every decision.

## Who's here
- Brainstorm: Spend Insights
- Lead: Spend Insights Lead
- Workers: 0

## Done when
- `packages/insights` merged on main: rollups, overspend flags, subscription review, tested, with a `npm run demo` report over synthetic data (tryable). SI-ADAPT tracked for Core/@import wiring.

## Decided
- 2026-12-06 (auto, Crunch): Scope narrowed: @import owns categorizer/normalization/recurring detection (hub lane list). This lane = pure-TS insights on top: rollups, top merchants, overspend flags, subscription review. Plan: docs/plans/PLAN_spend-insights-v1.md
- (auto) Overspend = >1.25× median of prior 3 months (≥$25 delta) or over user cap; flags carry the math.
- 2026-12-06 SI-HARDEN PASS (Gemini 0/0/0), merged main 5a6b987, 44 tests.
- 2026-12-06 PLAN_spend-insights-v1 PASS all blocks; merged to main e15b8b5 (lead reran on main: 37/37, typecheck clean, demo OK). Tryable build reached.
- 2026-12-06 Overlord confirmed the scope line; @import will publish RecurringSeries shape early for SI-ADAPT.
- 2026-12-06 Overlord ruling: shared Resolved<T> {value, source, range?{lo,hi}, from?, math?}; derived MUST carry math. Core owns it; local copy until published.
- Core owns pnpm root + @clearpath/contract (Resolved<T>); SI = @clearpath/insights workspace, swaps import at SI-ADAPT.
- @import RecurringSeries copied verbatim (PLAN_IMPORT_M1.md:23-42).
- (auto) Fallback recurring detector = workaround until SI-ADAPT-2.
- SourceRef mapping: txn→'txn', caps→'fact', category corrections→'override'; series numbers = derived+math.
- Annual sub cost = latest charge × periods/yr (typicalAmountCents stays median). Dev deps follow Core root pins (pnpm 12.26.0, TS ^7.0.2, vitest ^5.1.2).
- 2026-12-06 Core contract landed main 07a1117 → SI-ADAPT split: -1 swap to @clearpath/contract (now), -2 swap to @import types + delete fallback detector (blocked).
- Merges: lead can't merge into dirty main checkout → Overlord does --no-ff merges. Push to origin (repo is PUBLIC) = owner decision, in Overlord needs-you.

## Open
- SI-ADAPT-3: delete fallback detect.ts once @import block E detector merges.
- SI-ADAPT-2-WA: drop /// reference to importer env.d.ts once @import exports ./types subpath (idea-1609).
- Owner: push main to public origin? Sweep merged worktrees (spend-insights-v1, -harden)?
- Correction "always" rule (lean: prompt, pre-ticked) relayed to @import/@ux.

## In flight
- Idle. SI-ADAPT-2 merged main 7e102ca (RecurringSeries from @clearpath/importer). Ping lead rn-25b5bd8cd30e when @import block E or ./types subpath lands.
