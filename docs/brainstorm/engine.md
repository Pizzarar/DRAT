# Brainstorm Summary · ENGINE (`engine`)

> Rolling team brief (< ~5k tokens). Updated on every decision.

## Who's here
- Brainstorm: Engine
- Lead: Engine Lead · M3 math core
- Workers: 0

## Done when
- E1–E7 of `docs/PLAN_ENGINE_M3.md` merged to main with reviewer PASS, and `npm run demo -- fixtures/promo-cliff.json` (in packages/engine) prints the ledger, the strategy comparison and the asks.

## Decided
- 2026-12-06 (auto, Crunch): Engine = pure TypeScript package `packages/engine` (zero runtime deps), following the hub's TS/Tauri 2 ruling. Integer cents, APR in bps, half-even rounding.
- (auto) Interest: average daily balance when dated transactions exist; otherwise starting balance × APR/365 × days, tagged `assumed`.
- (auto) Resolved<T> = value + source(user|statement|derived|assumed) + range + from[] refs; outputs carry the union of their inputs' refs.
- (auto) `@money-plan` folded into `@engine` (agreed with Money Plan Buddy). Taken: minimums → EF floor (1 month, assumed) → extra; avalanche default + snowball toggle + interest delta in $; manual monthly amount in v1, derived later.
- (auto) Tryable build = demo CLI over 3 fixtures. No UI in this lane.
- Plan: `docs/PLAN_ENGINE_M3.md` (blocks E1–E7).

## Open
- (none blocking) RPC wrapping is owned by `@core-2`.

## In flight
- Plan handed to the Engine lead (see `vs who lead --lane engine`).
