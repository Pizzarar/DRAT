# PLAN · Core M0 spike v2: Tauri 2 desktop + Android (`core-2`)

Buddy: Core · 2026-12-06 · Crunch mode (auto). **v2 supersedes the pywebview/PyInstaller v1.**

## Idea
Before any schema or UI work, prove that one Svelte/TS codebase ships via Tauri 2 as a Windows desktop
app AND a sideloaded Android APK. Both builds must open the same encrypted local SQLite vault format.
The blob must be portable between them, because LAN sync later depends on it.

## Owner's words (verbatim, via hub)
- "i would want full mobile funtioanlity" (~10:43 PM ET Dec 5)
- "android" (~10:44 PM ET Dec 5)
- "Pick your lean and go" (Crunch mode ON)
- Hub Decided (docs/brainstorm/drat.md): Tauri 2 + TS everywhere; Python only for tooling;
  personal use, run from source OK, no installer/signing; sideloaded APK, no Play Store;
  2-way LAN sync with QR pairing, append-only facts with UUIDs; storage = whole-DB AES-GCM blob,
  Argon2id, atomic save, recovery key; no internet in v1.

## Decided
- (auto) Core keeps ownership of the schema and RPC contract. Facts get UUIDv7 ids, are append-only,
  and carry `device_id` and `created_at` (needed for the sync merge rule; schema v0 comes in M1, not here).
- (auto) Vault lives in **Rust** (Tauri command), not WASM in the webview:
  `rusqlite` (bundled) in-memory DB + `serialize`/`deserialize`, `aes-gcm`, `argon2` (Argon2id),
  random DEK wrapped by password-KEK and recovery-KEK, envelope header used as AAD.
  Why: native Argon2 speed on the phone, the key never sits in the JS heap, and the same crate
  compiles for both targets. Alt rejected for now: sql.js + WebCrypto + argon2-wasm, which is pure TS
  but slow and memory-hungry on Android. FINDINGS must say if Rust fought us.
- (auto) A single JSON-RPC-shaped Tauri command `rpc(method, params)` is the contract surface.
  The TS engine and parsers run in the webview and talk to storage only through it.
- (auto) Atomic save: tmp → fsync → rename, keep `.bak`. On Android, use the app-private files dir.
- (auto) Builds: Windows on `mediapp` (it has cargo, node, MSVC, JDK 17, and Rust android targets).
  The Android SDK and NDK are missing there (ANDROID_HOME is set but the dir doesn't exist): Lead installs them
  (sdkmanager: platform-tools, a platforms;android-34+ level, build-tools, ndk). Linux has no Rust/SDK, so
  don't build there; plain `npm` unit tests are fine. APK = debug or self-signed release, arm64.
- Primitives checked: `vs --help` (`vs remote mediapp` for Windows builds; no build/packaging verb),
  `vs profiles --role lead`, skills list (none cover Tauri). This adds no VS command or rule.

## B0 (inserted 2026-12-06, Overlord RULING Resolved<T>) — runs FIRST, other lanes wait on it
Overlord ruling (verbatim shape): `Resolved<T> = {value: T, source: 'statement'|'user'|'derived'|'assumed',
range?: {lo:T, hi:T}, from?: SourceRef[], math?: {formula: string, inputs: Resolved<unknown>[]}}`.
Rules: 'derived' MUST carry math; 'statement'/'user' SHOULD carry from[]; range only when uncertain.
Supersedes PLAN_ENGINE_M3.md:18 and PLAN_UX_M4.md:19 shapes.
- (auto) Repo layout = pnpm workspaces (`packages/*`, `app`), matching @import/@engine/@spend-insights plans.
- (auto) Contract package `packages/contract` (`@clearpath/contract`), platform-free TS, no deps.
- (auto) `SourceRef = {kind: 'statement'|'txn'|'balance'|'account'|'override'|'fact', id: string}` (id = UUIDv7 string).
  M1 schema v0 may add kinds (additive only, never rename).
- Type-level enforcement: `Resolved<T>` is a discriminated union, so `{source:'derived'}` without `math`
  fails to compile; helpers `stated()`, `userSet()`, `assumed()`, `derived(value, formula, inputs)`.

| Block | Touches | Clashes with | Kind |
|---|---|---|---|
| B0 Contract: root `package.json` + `pnpm-workspace.yaml` + `tsconfig.base.json`; `packages/contract/src/{resolved,source-ref,index}.ts`; vitest + `tsc --noEmit` type tests (`// @ts-expect-error` derived-without-math); `docs/CONTRACT.md` (one page: Resolved, SourceRef, rpc envelope `{method, params}`→`{ok,result}\|{ok:false,error:{code,message}}`) | root config, `packages/contract/**`, `docs/CONTRACT.md` | @engine E1 (root package.json: Engine only adds its workspace), @import/@spend-insights local types (they swap to import) | Root cause |

Done-check B0: `pnpm i && pnpm -F @clearpath/contract test && pnpm -F @clearpath/contract exec tsc --noEmit` green (Linux OK, pure TS). Merge to local main, then Buddy notifies lanes.

## Plan (M0 spike)
| Block | Touches | Clashes with | Kind |
|---|---|---|---|
| B1 Scaffold: `create-tauri-app` Svelte+TS+Vite in `app/`, `tauri android init`, `rpc` command with `ping`/`version`/`platform` | `app/` (new) | v1 `spike/m0/` WIP (drop it) | Root cause |
| B2 Vault (Rust): `vault.create/open/save/lock/exec/query` over rpc, 2 key slots, recovery key shown once; `cargo test` covering wrong password, tampered byte, recovery-key open, tmp left behind mid-save keeps original intact, and a golden blob fixture both platforms open | `app/src-tauri/src/vault.rs`, tests | none | Root cause |
| B3 Windows build on mediapp: `npm run tauri build` (or `tauri dev`), launch, UI does create → insert row → save → quit → reopen shows row; record exe size, cold start, RAM; no non-loopback TCP | `app/`, `app/FINDINGS.md` | none | Root cause |
| B4 Android build on mediapp: install SDK/NDK, `tauri android build --apk --target aarch64`, then run the same round-trip on an emulator (or record that only build was verified). Copy the blob desktop→emulator via adb and confirm it opens (portability) | `app/src-tauri/gen/android/`, FINDINGS | none | Root cause |
| B5 FINDINGS.md: go/no-go, numbers (APK size, Argon2 time on emulator vs desktop), gotchas, recommendation for the M1 scaffold | `app/FINDINGS.md` | none | Root cause |

Order: B1 → B2 → B3 → B4 → B5. B4 may start the SDK install in parallel with B2/B3.

## Done-check (Lead pastes raw output)
1. `cargo test` green on mediapp. 2. Windows app round-trip log or a small crop. 3. APK built (path and size).
4. Emulator round-trip or explicit "build-only". 5. Cross-platform blob opens. 6. FINDINGS with go/no-go.

Tryable build: the Windows app on mediapp plus an APK file. Owner sideloads the APK on their phone (offscreen ask from Buddy).

## Which lead
Core Lead rn-906e48356c09 (already live; re-steered).

## Out of scope
LAN sync and QR pairing (later Core/sync block), schema v0, master SPEC.md, real UI, iOS, signing, store.
Next Core plan: M1 = master SPEC.md + facts schema v0 (UUIDv7, append-only, overrides LWW) + RPC contract.

## Open
- If Tauri Android fails B4 hard: fallback is a Capacitor wrap of the same Svelte app plus a TS vault (Buddy writes it).
