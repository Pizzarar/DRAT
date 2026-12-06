# Brainstorm Summary · UX (`ux`)

> Rolling team brief (< ~5k tokens). Updated on every decision.

## Who's here
- Brainstorm: UX
- Lead: UX Lead · M4 screens
- Workers: 0

## Done when
- Clearpath Svelte UI ships onboarding + the main tabs + "Show the math" on every number, reading Core's RPC contract, usable on PC and reusable as the phone viewer.

## Decided
- Plan: `docs/PLAN_UX_M4.md` (binding). Crunch mode ON: act on lean, log `(auto)` decisions; stop only for deletes/releases/money/outward.
- Stack (hub): Svelte5/TS/Vite UI at `packages/ui` (@clearpath/ui); shell = Tauri 2 (Windows + Android APK, @core-2). Phone is FULL-function (owner: "i would want full mobile funtioanlity", "android"). Calculator not advice.
- Tabs Home / Spending / Debts / Goals. Every number via `<Num>` + Show-the-math popover (formula, tappable inputs, source badges, from[] provenance, range "lo to hi"; "assumed" gets fix-this). Show-the-math must reconcile (inputs add up to value).
- Light onboarding: passphrase + recovery key + import -> Home; "still using this card?" = Home queue cards. Import reachable any time (`<input type=file>`). 390px must do import, queue card action, Debts what-if (goal/extra payment/pay-first), category fix + "Always for <merchant>?". Targets >= 44px, no hover-only.
- Ownership: @ux = all screens. @import = categorizer, recurring detection, category rules. @spend-insights = rollups/top merchants/overspend/sub review (Spending fixtures mirror PLAN_spend-insights-v1.md:27-31). @engine/@money-plan = payoff math. All via Core RPC.
- Contract (Core, on main 07a1117, docs/CONTRACT.md): `Resolved<T>` {value, source statement|user|derived|assumed, range?, from?: SourceRef[], label?, math?}; derived requires math. SourceRef {kind statement|txn|balance|account|override|fact, id}; user-typed = fact, replacing derived = override. Labels via RPC `sources.describe` (Core M1; mocked under that name, missing -> '<kind> (missing)').
- Tasks: UX-CONTRACT-SWAP (import @clearpath/contract, join pnpm root; after B1 merge, before B4/B5). UX-RPC-SWAP (mock client -> real RPC, blocked on Core M1).

## Open
- @money-plan split note sits in idea-1597 (routed to engine); recheck when @money-plan gets a Buddy.

## In flight
- Lead rn-31bd015f5211. B1 5afdf5f review PASS 0/2/4; lead fixing 2 mediums (refRegistry leak, debt-row math not reconciling) + lows 3-5 + reconcile test before merge. Then UX-CONTRACT-SWAP. B2 d560747 (Num/popover) and B3 b671042 (shell/first-run) self-PASS, await rebase + review. Then B4‖B5. My watch: w-4476fae9 on lead.
