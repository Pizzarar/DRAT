# Brainstorm Summary · SPEND INSIGHTS (`spend-insights`)

> Rolling team brief (< ~5k tokens). Updated on every decision.

## Who's here
- Brainstorm: Spend Insights
- Lead: none
- Workers: 0

## Done when
- `packages/insights` merged on main: rollups, overspend flags, subscription review, tested, with a `npm run demo` report over synthetic data (tryable). SI-ADAPT tracked for Core/@import wiring.

## Decided
- 2026-12-06 (auto, Crunch): Scope narrowed: @import owns categorizer/normalization/recurring detection (hub lane list). This lane = pure-TS insights on top: rollups, top merchants, overspend flags, subscription review. Plan: docs/plans/PLAN_spend-insights-v1.md
- (auto) Overspend = >1.25× median of prior 3 months (≥$25 delta) or over user cap; flags carry the math.
- (auto) Fallback recurring detector = workaround until SI-ADAPT.

## Open
- SI-ADAPT: wire to Core facts schema + @import recurring series once they exist.
- Correction "always" rule (lean: prompt, pre-ticked) relayed to @import/@ux.

## In flight
- (none recorded yet)
