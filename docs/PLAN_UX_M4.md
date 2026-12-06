# PLAN · UX M4 · Clearpath screens on mock data (`@ux`)

## Idea
First tryable Clearpath UI: Svelte/TS app with the 4 tabs, light first-run, and "Show the math" on every number, running in a browser against a typed mock RPC client with fixture data. Core's Tauri 2 shell (Windows + Android APK) + real RPC plug in later. Same screens, full function on phone and PC.

## Owner's words (verbatim)
- 2026-12-06 (crunch): "Pick your lean and go"
- Hub (drat.md): "Calculator not advice: user picks goal, app shows math." "personal use only, runs on main PC occasionally, plus a phone app if possible."
- Owner ~10:43 PM ET Dec 5: "i would want full mobile funtioanlity"; ~10:44 PM ET: "android" -> hub: shell = Tauri 2 (Windows + Android), phone is full-function, not view-only.

## Decided
- Tabs: **Home** (this month: pay X here / Y there + queue cards), **Spending** (where money goes, by category/merchant, recurring list), **Debts** (payoff plan, goal picker: least interest / free up monthly cash soonest, deferred-interest promo cliff shown), **Goals** (savings targets + progress).
- Light onboarding: first run = create passphrase + show recovery key + import step (mocked file pick), then land on Home. "Still using this card?" checks are Home queue cards, not a wizard.
- Narrow-first layout, full function on phone (import, queue cards, what-ifs, category fixes all work at 390px; touch targets >= 44px, no hover-only affordances); bottom tab bar < 720px, side rail >= 720px.
- Import is a reachable action (not only first-run): file picker via standard `<input type=file>` so it works in Tauri desktop + Android WebView.
- What-ifs on Debts: goal picker + extra-payment amount + 'pay off card X first' override; results re-render with Show the math (mock engine).
- Category fix: change a txn's category -> prompt "Always for <merchant>?" (this one / always). @ux owns the screen; @import owns the rule (mock RPC `setCategoryRule`). Overlord ruling 2026-12-06.
- Spending data shape mirrors @spend-insights outputs (docs/plans/PLAN_spend-insights-v1.md:27-31).
- "Show the math": every money/date number renders through one `<Num>` component taking `Resolved<T> = {value: T, source: 'statement'|'user'|'derived'|'assumed', range?: {lo: T, hi: T}, from?: SourceRef[] (Core: {kind: statement|txn|balance|account|override|fact, id}; labels via RPC 'sources.describe' {refs} -> Record<'kind:id',string>, missing ref -> '<kind> (missing)', Core M1), label?: string, math?: {formula: string, inputs: Resolved<unknown>[]}}` (label? agreed with Core 2026-12-06; Overlord ruling 2026-12-06: one shared type owned by Core's contract file; defined locally with exactly this shape until Core publishes, swapped in UX-RPC-SWAP). Rules: 'derived' MUST carry math; 'statement'/'user' SHOULD carry from[]; range only when uncertain. Tap opens a popover with formula, inputs (recursively tappable), source badges, provenance (from[]: which statement/line or user edit), and range shown as 'lo to hi' when present. Fixtures + a test enforce: every 'derived' value in fixtures has math. "assumed" values get a visible badge + "fix this" link (ask-only-when-it-matters surface).
- Ownership: `@ux` owns all screens; `@engine` / `@spend-insights` / `@money-plan` own data and math. UX only consumes RPC.
- Stack: Svelte 5 + TypeScript + Vite in `packages/ui/` at repo root. Tests: vitest + svelte-check. No network calls, no external fonts/CDNs (zero-network rule).
- Visual: calm, readable finance UI first; light Hypnospace-style surreal touch allowed only in empty states / accents. Readability is the gate.
- Primitives checked: `vs --help` (no UI/scaffold verb), `vs spec`/`vs task` for @ux (empty), skills list (none for Svelte scaffolding). Nothing to reuse; repo has only README.

## Blocks
| Block | Touches | Clashes with | Kind |
|---|---|---|---|
| B1 Scaffold + RPC contract stub | `packages/ui/` (package.json, vite, tsconfig), `packages/ui/src/lib/rpc/{types.ts,client.ts,mock.ts}`, `packages/ui/src/lib/fixtures/` | @core-2 (owns the real contract) | **Workaround**: mock client + local types. Follow-up: B6 (vs task UX-RPC-SWAP) replaces mock with Core's contract once @core-2 publishes it. |
| B2 `<Num>` + Show-the-math popover + source badges | `packages/ui/src/lib/components/Num.svelte`, `MathPopover.svelte` | none | Root cause |
| B3 Shell: tab nav (responsive), router, first-run flow (passphrase, recovery key, mock import) + reachable Import action | `packages/ui/src/App.svelte`, `packages/ui/src/routes/*`, `packages/ui/src/lib/components/Nav.svelte` | none | Root cause (passphrase is UI-only mock until Core storage: covered by B6) |
| B4 Home + Debts tabs (queue cards actionable; Debts what-ifs) | `packages/ui/src/routes/Home.svelte`, `Debts.svelte` | fixtures from B1 | Root cause |
| B5 Spending + Goals tabs (category fix + 'Always for merchant?' prompt; Goals editable) | `packages/ui/src/routes/Spending.svelte`, `Goals.svelte` | fixtures from B1 | Root cause |
| B6 (later, not this plan's done) swap mock -> real RPC | `packages/ui/src/lib/rpc/client.ts` | @core-2 | follow-up for B1/B3 workaround |

Order: B1 -> B2 -> B3 -> (B4 ‖ B5). B4/B5 can run as parallel workers.

## Fixtures
Realistic synthetic data: 2 checking/savings accounts, 4 cards (one with a deferred-interest promo ending in ~3 months, one "maybe unused"), 1 car loan, ~3 months of transactions, ~6 recurring subs, 2 savings goals. Every derived number carries `math`.

## Done-check (tryable build)
- `cd packages/ui && npm ci && npm run check && npm test && npm run build` all green.
- `npm run dev` -> open in browser: first-run flow completes, all 4 tabs render with fixture data at 390px and 1280px widths; at 390px: import, a queue card action, a Debts what-if, and a category fix with 'always' all complete, tapping any number opens Show the math.
- Lead attaches 390px + 1280px screenshots of each tab (crop, not full-page) to the PR / report.
- Grep check: no `http://` / `https://` fetch or external asset URLs in `packages/ui/src` and `packages/ui/index.html`.

## Lead
New `@ux` lead (Lead - Claude). Review + merge gates apply (`vs verdict`).

## Out of scope
Tauri shell/APK build (@core-2), real storage/encryption, real parsers/engine math, phone packaging, B6.
