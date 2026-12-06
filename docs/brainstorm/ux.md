# Brainstorm Summary · UX (`ux`)

> Rolling team brief (< ~5k tokens). Updated on every decision.

## Who's here
- Brainstorm: UX
- Lead: UX Lead · M4 screens
- Workers: 0

## Done when
- Clearpath Svelte UI ships onboarding + the main tabs + "Show the math" on every number, reading Core's RPC contract, usable on PC and reusable as the phone viewer.

## Decided
- (inherited from hub `drat.md`) Svelte/TS in pywebview; same UI reused on phone (view-only snapshot, hub lean). Calculator not advice: user picks goal, app shows math.
- 2026-12-06 (auto, crunch): tabs = Home / Spending / Debts / Goals; every number via `<Num>` + Show-the-math popover (formula, inputs, source badges; "assumed" gets fix-this link).
- 2026-12-06 (auto): light onboarding (passphrase + recovery key + import -> Home); "still using this card?" = Home queue cards, no wizard.
- 2026-12-06 (auto): @ux owns all screens; @engine/@spend-insights/@money-plan own data+math. Narrow-first layout.
- 2026-12-06 (auto): M4 built on mock RPC + fixtures in `ui/` (Svelte5/TS/Vite). Swap to Core contract = task UX-RPC-SWAP (blocked on @core-2).

## Open
- @spend-insights / @money-plan Buddies not yet told about the screens-vs-math split (no live Buddies there).

## In flight
- Plan `docs/PLAN_UX_M4.md` -> UX Lead · M4 screens (rn-31bd015f5211), B1->B2->B3->(B4‖B5).
