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

## Open
- (none blocking) RPC wrapping is owned by `@core-2`.


## In flight
- Lead rn-181600111243. On main: E1–E3 cc07b34, E1b b763379, E4–E5 cbcc1c5.
- On branch engine-m3 (not merged): E6 a395d6f + E4–E5 lows 34c7db3, E7 demo 8cd3ab6. Waiting on the lead's Gemini review → merge.
- Buddy ran the demo in the worktree (`pnpm run demo -- fixtures/promo-cliff.json`): ledger, strategy comparison, goal answers and asks all printed.
- After E6–E7 merge, nothing Open → post looks-done.
