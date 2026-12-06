# PLAN · UX M4 · Clearpath screens on mock data (`@ux`)

## Idea
First tryable Clearpath UI: Svelte/TS app with the 4 tabs, light first-run, and "Show the math" on every number, running in a browser against a typed mock RPC client with fixture data. Core's pywebview shell + real RPC plug in later.

## Owner's words (verbatim)
- 2026-12-06 (crunch): "Pick your lean and go"
- Hub (drat.md): "Calculator not advice: user picks goal, app shows math." "personal use only, runs on main PC occasionally, plus a phone app if possible."

## Decided
- Tabs: **Home** (this month: pay X here / Y there + queue cards), **Spending** (where money goes, by category/merchant, recurring list), **Debts** (payoff plan, goal picker: least interest / free up monthly cash soonest, deferred-interest promo cliff shown), **Goals** (savings targets + progress).
- Light onboarding: first run = create passphrase + show recovery key + import step (mocked file pick), then land on Home. "Still using this card?" checks are Home queue cards, not a wizard.
- Narrow-first layout (phone viewer reuses this UI); bottom tab bar < 720px, side rail >= 720px.
- "Show the math": every money/date number renders through one `<Num>` component taking `Resolved<T> = {value, source: 'statement'|'user'|'derived'|'assumed', math?: {formula: string, inputs: Resolved<any>[]}}`; tap opens a popover with formula, inputs (recursively tappable), and source badges. "assumed" values get a visible badge + "fix this" link (ask-only-when-it-matters surface).
- Ownership: `@ux` owns all screens; `@engine` / `@spend-insights` / `@money-plan` own data and math. UX only consumes RPC.
- Stack: Svelte 5 + TypeScript + Vite in `ui/` at repo root. Tests: vitest + svelte-check. No network calls, no external fonts/CDNs (zero-network rule).
- Visual: calm, readable finance UI first; light Hypnospace-style surreal touch allowed only in empty states / accents. Readability is the gate.
- Primitives checked: `vs --help` (no UI/scaffold verb), `vs spec`/`vs task` for @ux (empty), skills list (none for Svelte scaffolding). Nothing to reuse; repo has only README.

## Blocks
| Block | Touches | Clashes with | Kind |
|---|---|---|---|
| B1 Scaffold + RPC contract stub | `ui/` (package.json, vite, tsconfig), `ui/src/lib/rpc/{types.ts,client.ts,mock.ts}`, `ui/src/lib/fixtures/` | @core-2 (owns the real contract) | **Workaround**: mock client + local types. Follow-up: B6 (vs task UX-RPC-SWAP) replaces mock with Core's contract once @core-2 publishes it. |
| B2 `<Num>` + Show-the-math popover + source badges | `ui/src/lib/components/Num.svelte`, `MathPopover.svelte` | none | Root cause |
| B3 Shell: tab nav (responsive), router, first-run flow (passphrase, recovery key, mock import) | `ui/src/App.svelte`, `ui/src/routes/*`, `ui/src/lib/components/Nav.svelte` | none | Root cause (passphrase is UI-only mock until Core storage: covered by B6) |
| B4 Home + Debts tabs | `ui/src/routes/Home.svelte`, `Debts.svelte` | fixtures from B1 | Root cause |
| B5 Spending + Goals tabs | `ui/src/routes/Spending.svelte`, `Goals.svelte` | fixtures from B1 | Root cause |
| B6 (later, not this plan's done) swap mock -> real RPC | `ui/src/lib/rpc/client.ts` | @core-2 | follow-up for B1/B3 workaround |

Order: B1 -> B2 -> B3 -> (B4 ‖ B5). B4/B5 can run as parallel workers.

## Fixtures
Realistic synthetic data: 2 checking/savings accounts, 4 cards (one with a deferred-interest promo ending in ~3 months, one "maybe unused"), 1 car loan, ~3 months of transactions, ~6 recurring subs, 2 savings goals. Every derived number carries `math`.

## Done-check (tryable build)
- `cd ui && npm ci && npm run check && npm test && npm run build` all green.
- `npm run dev` -> open in browser: first-run flow completes, all 4 tabs render with fixture data at 390px and 1280px widths, tapping any number opens Show the math.
- Lead attaches 390px + 1280px screenshots of each tab (crop, not full-page) to the PR / report.
- Grep check: no `http://` / `https://` fetch or external asset URLs in `ui/src` and `ui/index.html`.

## Lead
New `@ux` lead (Lead - Claude). Review + merge gates apply (`vs verdict`).

## Out of scope
pywebview shell, real storage/encryption, real parsers/engine math, phone packaging, B6.
