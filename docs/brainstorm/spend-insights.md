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
- 2026-12-06 Overlord confirmed the scope line; @import will publish RecurringSeries shape early for SI-ADAPT.
- 2026-12-06 Overlord ruling: shared Resolved<T> {value, source, range?{lo,hi}, from?, math?}; derived MUST carry math. Core owns it; local copy until published.
- Core owns pnpm root + @clearpath/contract (Resolved<T>); SI = @clearpath/insights workspace, swaps import at SI-ADAPT.
- @import RecurringSeries copied verbatim (PLAN_IMPORT_M1.md:23-42).
- (auto) Fallback recurring detector = workaround until SI-ADAPT.

## Open
- SI-ADAPT: wire to Core facts schema + @import recurring series once they exist.
- Correction "always" rule (lean: prompt, pre-ticked) relayed to @import/@ux.

## In flight
- Spend Insights Lead rn-25b5bd8cd30e: tip 49c8867 (fixes verified, audit 0, 37 tests) under Gemini Review rn-9240aac89b02 → vs verdict → merge.
