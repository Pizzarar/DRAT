# PLAN · Core M0 packaging spike (`core-2`)

Buddy: Core · 2026-12-06 · Crunch mode (auto)

## Idea
De-risk the hub's stack ruling before any schema/UI work: prove pywebview + Svelte/TS + Python
freeze into ONE Windows exe, with the encrypted in-memory SQLite save/load path working. If it
fights us, switch to Tauri now while it's cheap (RPC stays JSON-RPC-shaped, so UI survives).

## Owner's words (verbatim)
- "Pick your lean and go" (Crunch mode ON, 2026-12-06)
- Hub ruling (docs/brainstorm/drat.md): "Stack: pywebview + Svelte/TS UI + Python in ONE frozen
  process (not Tauri sidecar)… Storage: plain SQLite in memory, whole DB AES-GCM-encrypted at rest
  (Argon2id key), atomic save… Add recovery key at setup… Windows only v1… No network at all in v1."

## Decided
- (auto) Core owns the ledger schema + RPC contract (master SPEC.md). @import/@engine propose
  changes; Core merges. @ingest's "owns the shared ledger schema" claim is overridden; @ingest
  overlaps @import (flagged to hub, not deleted).
- (auto) M0 spike before schema/spec. Spike code lives in `spike/m0/` and is throwaway; what
  survives is the findings doc + the crypto/save module if it's clean.
- Primitives checked: `vs --help` (no packaging/build verb; `vs remote mediapp` = Windows 10.0.26300,
  WebView2 158, Python 3.14.7 → use it for the Windows done-check), `vs profiles --role lead`.
  No skills cover pywebview packaging. Nothing to reuse; this adds no VS command/rule.
- Freezer: try PyInstaller first (onedir + onefile both measured); Nuitka only if PyInstaller fails.
- Crypto libs: `cryptography` (AESGCM) + `argon2-cffi` (Argon2id, low-level hash_secret_raw).
- Envelope: header {magic, version, kdf params, salt, nonce} + AES-GCM(sqlite `serialize()` bytes),
  header as AAD. Two key slots: password-derived KEK and recovery-key KEK both wrap one random DEK.
- Atomic save: write `file.tmp` → fsync → `os.replace` → keep `file.bak` of previous.
- Zero network: no CDN fonts/scripts; Svelte build is bundled into the exe and loaded via file/http-local
  served by pywebview only.

## Plan
| Block | Touches | Clashes with | Kind |
|---|---|---|---|
| B1 Skeleton: Svelte+TS (Vite) UI calling Python via pywebview `js_api`, single JSON-RPC `call(method, params)` entry, `ping`/`version` methods | `spike/m0/ui/`, `spike/m0/app/` | none | Root cause |
| B2 Vault: in-memory sqlite3, `serialize`/`deserialize`, envelope encrypt/decrypt, DEK + 2 key slots (password, recovery key shown once), atomic save + .bak; RPC `vault.create/open/save/lock`; pytest incl. wrong-password, tampered byte, kill-mid-save (tmp left behind, original intact) | `spike/m0/app/vault.py`, `spike/m0/tests/` | none | Root cause |
| B3 Freeze: PyInstaller spec, build on `mediapp` via `vs remote` (Windows-native build; no cross-compile). Record exe size (onedir/onefile), cold start to first paint, memory | `spike/m0/build/`, `spike/m0/FINDINGS.md` | none | Root cause |
| B4 Verdict: FINDINGS.md: go/no-go on pywebview vs Tauri, numbers, gotchas (WebView2 missing path, AV false positives on unsigned onefile, Defender SmartScreen), recommendation for M1 scaffold | `spike/m0/FINDINGS.md`, `docs/brainstorm/core-2.md` (Buddy updates) | none | Root cause |

Order: B1 → B2 (parallel OK) → B3 → B4.

## Done-check (Lead runs, pastes raw output)
1. `cd spike/m0 && python -m pytest -q` green (Linux + on mediapp).
2. On mediapp: built exe launches, UI shows `ping` round-trip + vault create → save → quit → reopen
   shows the same row. Screenshot crop (small) or log line proof.
3. Kill test on mediapp: `taskkill /F` during a save loop → reopen succeeds from file or .bak.
4. Network check: no outbound connections during a run (`Get-NetTCPConnection -OwningProcess`
   shows none to non-loopback).
5. FINDINGS.md has the numbers + a one-line go/no-go.

Tryable build = the B3 exe on mediapp (owner can run it there).

## Which lead
Fresh `Lead - Claude` in lane `core-2` (none was live).

## Out of scope
Real schema, master SPEC.md, onboarding/tabs UI, code signing, installer, auto-update, Mac.
Next Core plan (after B4 PASS): M1 scaffold + SPEC.md + facts-only schema v0.

## Open
- If pywebview fails B3: Tauri swap plan (Buddy writes; no owner ask needed under Crunch unless cost).
