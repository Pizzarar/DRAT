# Brainstorm Summary · ENGINE (`engine`)

> Rolling team brief (< ~5k tokens). Updated on every decision.

## Who's here
- Brainstorm: Engine
- Lead: Engine Lead · M3 math core
- Workers: 2

## Done when
- E1–E7 of `docs/PLAN_ENGINE_M3.md` merged to main with reviewer PASS, and `npm run demo -- fixtures/promo-cliff.json` (in packages/engine) prints the ledger, the strategy comparison and the asks.

## Decided
- 2026-12-06 (auto, Crunch): Engine = pure TypeScript package `packages/engine` (zero runtime deps), following the hub's TS/Tauri 2 ruling. Integer cents, APR in bps, half-even rounding.
- (auto) Interest: average daily balance when dated transactions exist; otherwise starting balance × APR/365 × days, tagged `assumed`.
- Overlord RULING: Resolved<T> = {value, source, range?:{lo,hi}, from?, math?:{formula,inputs}}; derived MUST carry math. Owned by Core's contract file; Engine keeps a local identical copy until Core publishes (swap = follow-up).
- (auto) `@money-plan` folded into `@engine` (agreed with Money Plan Buddy). Taken: minimums → EF floor (1 month, assumed) → extra; avalanche default + snowball toggle + interest delta in $; manual monthly amount in v1, derived later.
- (auto) Tryable build = demo CLI over 3 fixtures. No UI in this lane.
- Plan: `docs/PLAN_ENGINE_M3.md` (blocks E1–E7).

## Open
- (none blocking) RPC wrapping is owned by `@core-2`.
- (in flight as E1b) Core published @clearpath/contract at 07a1117; Engine swaps to it.

## In flight
- Lead rn-181600111243. E1–E3 PASS (Gemini 0/1/2), merged to main cc07b34. E4–E5 in progress, carrying the review's 1 Medium (stale payoffMonth after a new charge) + 2 Lows.
- Note: vitest 5 (pnpm 12 blocks esbuild without Core's root); revisit when Core B0 lands.
- E1–E3 PASS (Review 0/1/2 d07416a) → merged to main cc07b34. Next: E4–E5.
