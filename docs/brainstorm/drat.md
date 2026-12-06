# Brainstorm Summary · DRAT (`drat`)

> Rolling team brief (< ~5k tokens). Updated on every decision.

## Who's here
- Brainstorm: RiffBot
- Lead: Overlord
- Workers: 0

## Done when
- Hub never completes; it sorts and splits DRAT work into Teams.

## Decided
- 2026-12-06: Product = "Clearpath" (working name), private desktop finance awareness app for regular people. No cloud/accounts/bank linking/aggregators/LLM/telemetry. Calculator not advice: user picks goal, app shows math. Owner's riff (msg 2026-12-06) is the base design.
- Hub rulings on DECIDEs (lanes may overturn with evidence):
  - (superseded) Stack: pywebview single process; replaced by Tauri 2 + TS everywhere (see below).
  - Storage: plain SQLite in memory, whole DB AES-GCM-encrypted at rest (Argon2id key), atomic save. Drops SQLCipher Windows packaging risk. Backup = same blob. Add recovery key at setup.
  - Facts-only applies to category_id/transfer_pair_id too: store user overrides/confirmations, derive the rest.
  - Categorizer: rules + learned merchant rules only in v1; no ML.
  - 2026-12-06 SCOPE CHANGE (owner): personal use only, runs on main PC occasionally, plus a phone app if possible. Drops: end-user scope, clean-VM packaging spike, installer, code signing, many-bank parser burden (still OFX+CSV wizard, generic). Run from source (shortcut -> pywebview window), no freezing.
  - 2026-12-06 owner: FULL mobile functionality (not view-only). Supersedes snapshot idea AND the pywebview/Python ruling: one TypeScript codebase (Svelte UI + TS engine) shipped via Tauri 2 to desktop and phone. Phone = Android (owner 2026-12-06): sideloaded APK, no Play Store, no fees. Python kept only for tooling (synthetic data generator, reference math checks). Two-way sync over local Wi-Fi with QR pairing, no cloud; facts are append-only with UUIDs so merge = union + last-writer-wins on overrides.
  - No network at all in v1, including update checks.
  - Reconcile failure = import with "unverified" badge + review, not hard reject.
  - Goals: drop "debt-free fastest" (same answer as least interest); add "free up monthly cash soonest".
  - Deferred-interest promos are first-class in the engine (promo end + back-interest cliff).
  - Onboarding: ask "still using this card?" per debt (blind-spot check on day 1); 10-card budget, rest to Home queue.
## Open
- (none: waiting on owner to confirm lane spin-off)

## In flight
- (none recorded yet)

## Teams
- @core-2: M0 re-planned Tauri 2 + Android (Rust vault); lead re-steered. Owns schema + contract + Resolved<T> = {value, source, range?:{lo,hi}, from?: SourceRef[], math?:{formula, inputs}}; derived requires math. needs-you: repo is public.
- @import: plan rev 2 TS (packages/importer), Python only tools/synth. Aligned.
- @engine: lead running M3 (TS, aligned). money-plan merged in by Overlord; leftover Money Plan Buddy to retire.
- @ux: plan v2 Tauri full-mobile mutations. Aligned.
- @spend-insights: kept as TS insights layer (rollups, overspend, subscription review); categorizer stays @import.
- @ingest: on hold, 0 commits, notes handed to @import. Merge into @import awaiting owner OK.
- @bugs-2: idle until code exists.

## Unsplit threads
- (spun off) Proposed lanes: Core (Tauri 2 desktop+mobile shell, encrypted storage, facts schema w/ UUIDs, API contract, master SPEC), Import (TS parsers + detection + Python synthetic fixtures), Engine (TS pure math), UX (responsive Svelte, phone + desktop). Sync (Wi-Fi QR pairing, fact merge) starts once Core schema lands.
