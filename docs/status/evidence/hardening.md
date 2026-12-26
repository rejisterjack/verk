# Hardening Evidence

Status: PARTIAL

## Passing Local Evidence

- Full Rust workspace tests excluding the Tauri package.
- Native desktop contract tests.
- Loopback Host/Origin security and authenticated-surface tests.
- Service-account read/write scope and cross-team authorization matrix.
- Full-file backup SHA-256, immutable read-only verification, path redaction, and offline-only restore staging.
- Clearly labeled synthetic previous-desktop SQLite upgrade coverage, including representative data preservation, trigger/FTS behavior, rollback, WAL recovery, corruption refusal, migration checksums, and unknown-future-schema refusal.
- Diagnostics JSON/ZIP secret-redaction tests.
- Search and issue performance budget tests.
- UI unit, browser journey, axe, Lighthouse, SDK, and extension tests.

## Release Evidence Still Required

This worktree is not an immutable release candidate. A final PASS requires the exact commit SHA, clean-checkout commands, runner OS/hardware, retained machine-readable security and performance reports, p50/p95/p99 HTTP-level measurements under sustained concurrency, killed-process recovery evidence, complete credential/role/surface authorization matrices, and reviewer approval.
