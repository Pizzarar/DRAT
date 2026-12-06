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
- Overlord RULING: Resolved<T> = {value, source, range?:{lo,hi}, from?, math?:{formula,inputs}}; derived MUST carry math. Owned by Core's contract file; Engine keeps a local identical copy until Core publishes (swap = follow-up).
- (auto) `@money-plan` folded into `@engine` (agreed with Money Plan Buddy). Taken: minimums → EF floor (1 month, assumed) → extra; avalanche default + snowball toggle + interest delta in $; manual monthly amount in v1, derived later.
- (auto) Tryable build = demo CLI over 3 fixtures. No UI in this lane.
- Plan: `docs/PLAN_ENGINE_M3.md` (blocks E1–E7).

## Decided (cont.)
- (auto) Unknown APR default 24%, range 10–36%. Demo runs via tsx devDep. Merge gate adds a scratch-merge of main + frozen install + `pnpm -r typecheck/test`.

- (auto) Questions (asks) are measured against the least-interest plan only; a guessed balance that matters only under a user-chosen strategy won't produce a question (accepted for v1, review rn-259fb4ca4a09).

## Open
- None. Parked: idea-1610 (code comment, Low). RPC wrapping is owned by `@core-2`.


## In flight
- None. Plan E1–E7 + follow-ups merged; final main 6d2a868 (engine 415 tests). Tryable: `cd packages/engine && pnpm demo fixtures/promo-cliff.json`. Looks-done posted 2026-12-06.
