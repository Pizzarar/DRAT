# Brainstorm Summary · UX (`ux`)

> Rolling team brief (< ~5k tokens). Updated on every decision.

## Who's here
- Brainstorm: UX
- Lead: UX Lead · M4 screens
- Workers: 2

## Done when
- Clearpath Svelte UI ships onboarding + the main tabs + "Show the math" on every number, reading Core's RPC contract, usable on PC and reusable as the phone viewer.

## Decided
- (inherited from hub `drat.md`) Svelte/TS UI. 2026-12-06 hub stack change: shell = Tauri 2 (Windows + Android APK); phone is FULL-function (owner: "i would want full mobile funtioanlity", "android"). Calculator not advice: user picks goal, app shows math.
- 2026-12-06 (auto, crunch): tabs = Home / Spending / Debts / Goals; every number via `<Num>` + Show-the-math popover (formula, inputs, source badges; "assumed" gets fix-this link).
- 2026-12-06 (auto): light onboarding (passphrase + recovery key + import -> Home); "still using this card?" = Home queue cards, no wizard.
- 2026-12-06 (auto): @ux owns all screens; @engine/@spend-insights/@money-plan own data+math. Narrow-first layout.
- 2026-12-06 (auto): M4 built on mock RPC + fixtures in `ui/` (Svelte5/TS/Vite). Swap to Core contract = task UX-RPC-SWAP (blocked on @core-2).
- 2026-12-06 (auto): @spend-insights agreed split + adopted Resolved<T>. Categorize/recurring detection = @import; rollups/top merchants/overspend/sub review = @spend-insights (`packages/insights`, plan docs/plans/PLAN_spend-insights-v1.md). Spending fixtures mirror those outputs (steer sent to lead).

- 2026-12-06 (auto): phone full-function in M4: import action, actionable queue cards, Debts what-ifs, category fix + 'Always for <merchant>?' prompt (Overlord: @ux owns screen, @import owns rule). 390px done-check covers all four.
- 2026-12-06 Overlord ruling: one shared `Resolved<T>` {value, source, range?, from?: SourceRef[], math?} owned by Core's contract; 'derived' MUST have math. UX defines it locally with that exact shape until Core publishes (UX-RPC-SWAP).
- 2026-12-06 Core agreed: optional `label?: string` on Resolved<T> (inputs stay Resolved[]); UI lives at `packages/ui/` for Core's pnpm glob. Core pings hash when B0 merges -> UX-RPC-SWAP.
- 2026-12-06: SourceRef = Core's {kind,id}, kinds statement|txn|balance|account|override|fact (no 'user'; user inputs = fact). Provenance labels via RPC `sources.describe` {refs} -> Record<'kind:id',string>, missing -> '<kind> (missing)'; Core ships it in M1, UX mocks it under that name. User-typed values = fact; replacing a derived value = override.

## Open
- @money-plan split note sits in idea-1597 (routed to engine); recheck when @money-plan gets a Buddy.

## In flight
- Plan `docs/PLAN_UX_M4.md` -> UX Lead · M4 screens (rn-31bd015f5211), B1 -> B2‖B3 -> B4‖B5 (lead's order). B1 in progress with worker UX1 (rn-837358fd546f); Spending types/fixtures mirror @spend-insights in B1. Lead re-briefed on the Tauri/full-mobile changes.
