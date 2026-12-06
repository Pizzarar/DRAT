# Brainstorm Summary · CORE (`core-2`)

> Rolling team brief (< ~5k tokens). Updated on every decision.

## Who's here
- Brainstorm: Core
- Lead: Core Lead · M0 spike
- Workers: 1

## Done when
- M0 spike PASS (Tauri 2 Windows app + Android APK, Rust encrypted vault round-trip, portable blob, go/no-go in app/FINDINGS.md); later M1 scaffold + master SPEC.md + schema v0; M6 hardening.

## Decided
- 2026-12-06 (auto, Crunch): Core owns ledger schema + RPC contract (master SPEC.md); @import/@engine propose, Core merges. @ingest schema claim overridden; overlap (@ingest/@import, @money-plan/@engine, @spend-insights/@import) sent to hub RiffBot.
- 2026-12-06 owner stack change ("i would want full mobile funtioanlity", "android"): v1 pywebview plan superseded.
- 2026-12-06 (auto): M0 v2 = Tauri 2 Windows + Android spike. Vault in Rust (rusqlite in-memory + serialize, aes-gcm, argon2id, DEK wrapped by password + recovery KEKs, tmp→fsync→rename + .bak), one `rpc(method, params)` command; TS engine talks only via rpc. Builds on `mediapp` (Android SDK/NDK to install). Facts get UUIDv7 + device_id (schema in M1).

- 2026-12-06 Overlord RULING: Resolved<T> is owned by Core. (auto) Ships as `packages/contract` (@clearpath/contract), a discriminated union so derived requires math; SourceRef={kind,id(UUIDv7)}; Core owns the pnpm workspaces root. Block B0 runs first; Engine/Import/SI/UX Buddies notified.
- 2026-12-06 (auto) contract amendments: `label?: string` on Resolved (UX ask; Overlord approved); SourceRef kinds statement|txn|balance|account|override|fact, user inputs = fact (no 'user' kind, no key form). UX ui → packages/ui.
- 2026-12-06 (auto) @clearpath/contract stays source-only TS (no built dist): every consumer runs through Vite/vitest/tsx and the app bundles it. Revisit only if plain node has to load it.
- 2026-12-06 (auto) Svelte packages (app, packages/ui) keep a local typescript ^6.0.3 (svelte-check 4.7.9 crashes on TS7); all else on root ^7.0.2. Revisit under UX-TS7.

## Open
- After M0: M1 = master SPEC.md + facts schema v0 (UUIDv7, append-only, LWW overrides) + RPC contract (incl. `sources.describe` {refs}→Record<'kind:id',string>, unknown→'<kind> (missing)', UX ask; plus UX write methods from vs task UX-RPC-SWAP: import, resolveQueueCard, getDebtPlan, setTxnCategory, setCategoryRule (@import owns logic), updateGoal, setCardFact, setExtraBudgetFact → fact rows). LAN sync/QR pairing block later.
- Fallback if Tauri Android fails: Capacitor + TS vault.

## In flight
- docs/PLAN_CORE_M0_SPIKE.md v2 (B0 contract first, then B1-B5) → Core Lead rn-906e48356c09 (re-steered from v1).
- B0 DONE: @clearpath/contract on local main 07a1117 (Core6 PASS 0H/0M/2L), lanes + SI lead pinged. Queued: idea-1601 (insights stale npm lock), idea-1602 (engine TS ^5.9 → ^7).
- B1 Tauri scaffold PASS by Core3: 34694fe on core2-tauri (app/ only, verified on mediapp); lead to rebase onto 07a1117, review, merge. Android SDK/NDK r27d + emulator AVD drat_test installed on mediapp (Core4 PASS).
- Next: B2 Rust vault → B3 Windows round-trip → B4 APK + emulator + blob portability → B5 FINDINGS. Watch w-1f4108f8 on lead rn-906e48356c09.
- Root lockfile fixed: local main 8a19cf3 (frozen install EXIT=0, all suites green). Core gate = committed lock + frozen install + pnpm -r typecheck. UX pinged. Side bug idea-1606 (vs worktree node_modules symlink vs pnpm -r) → @bug.
- B1 FAIL (Core7 review): rpc missed the CONTRACT envelope, app lacked the contract dep, plus temp_dir fallback and loose CSP. B2 vault built 239b63f (24 cargo tests, Argon2id 64MiB t3 p4 = 73-81 ms on mediapp, golden fixture). Core8 fixing on core2-vault, then B1+B2 get one Gemini review. Steer: no temp_dir fallback (hard error).
- Builds reach mediapp via git bundle + scp (no push needed). A GUI launch on mediapp needs the owner to approve it on that screen.
- B0 PASS: @clearpath/contract merged to local main 07a1117 (Review Core6 PASS 0/0/2).

- Pending owner: needs-you on pushing to the PUBLIC GitHub repo (lean: make private, then push).
- Engine lane shows a Buddy CONFLICT (Engine + Money Plan); hub's to sort.
