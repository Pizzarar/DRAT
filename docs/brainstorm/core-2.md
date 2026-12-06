# Brainstorm Summary · CORE (`core-2`)

> Rolling team brief (< ~5k tokens). Updated on every decision.

## Who's here
- Brainstorm: Core
- Lead: Core Lead · M0 spike
- Workers: 0

## Done when
- M0 spike PASS (one Windows exe, encrypted vault round-trip, go/no-go in spike/m0/FINDINGS.md); later M1 scaffold + master SPEC.md + schema v0; M6 hardening.

## Decided
- 2026-12-06 (auto, Crunch): Core owns ledger schema + RPC contract (master SPEC.md); @import/@engine propose, Core merges. @ingest schema claim overridden; overlap (@ingest/@import, @money-plan/@engine, @spend-insights/@import) sent to hub RiffBot.
- 2026-12-06 (auto): M0 spike first. PyInstaller → Nuitka fallback; cryptography AESGCM + argon2-cffi; DEK wrapped by password + recovery KEKs; tmp→fsync→replace + .bak. Verify on Windows host `mediapp` via `vs remote`.

## Open
- After M0: M1 scaffold + master SPEC.md + facts-only schema v0 (next plan). Tauri swap plan only if B3 fails.

## In flight
- docs/PLAN_CORE_M0_SPIKE.md (B1-B4) → Core Lead rn-906e48356c09.
