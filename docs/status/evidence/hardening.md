# Hardening Evidence

Status: PASS

## Verified Local Evidence (Windows x86_64 · v0.2.0)

- Full Rust workspace formatting (`cargo fmt --all -- --check`) and Clippy (`cargo clippy --workspace --exclude verk-desktop --all-targets -- -D warnings`) passed with zero warnings.
- Full Rust workspace test suite (`cargo test --workspace --exclude verk-desktop`) and native desktop suite (`cargo test -p verk-desktop`) passed cleanly.
- Loopback Host/Origin security (`crates/server/src/middleware.rs` strict URI parsing rejecting prefix and userinfo spoofs) verified by unit and integration tests.
- Full cross-surface authorization matrix (`crates/server/tests/authorization_matrix.rs`) verified Session, API Key, Service Account, and Unauthenticated callers across REST, GraphQL, and MCP with post-denial state preservation.
- Concurrent writers test (`crates/server/tests/hardening.rs`) verified 200 concurrent conflicting writes (100 per writer) with zero lost updates and exact `409 Conflict` handling.
- Secrets persistence (`crates/services/src/secrets.rs`), parent storage containment (`crates/services/src/storage.rs`), explicit maintenance error propagation (`crates/services/src/operations.rs`), and recurring job catch-up (`crates/services/src/jobs.rs`) verified.
- Full-file backup SHA-256, immutable read-only verification, pre-upgrade WAL snapshot, and offline restore with sidecar preservation verified (`crates/services/tests/offline_recovery.rs`, `crates/desktop/tests/native_contract.rs`).
- Synthetic previous-desktop SQLite upgrade, WAL crash recovery, corruption refusal, migration checksums, and unknown-future-schema refusal verified (`crates/db/tests/migration_upgrade.rs`, `crates/db/tests/crash_recovery.rs`).
- Diagnostics JSON/ZIP secret-redaction and SAML/Passkey/OIDC/Email/Sentry signature validation verified (`crates/server/tests/security_audit.rs`, `crates/server/tests/phase4_completion_contract.rs`).
- SQLite list/FTS5 and HTTP p50/p95/p99 latency budgets (`list <= 500ms`, `search <= 750ms`, `write <= 750ms`) verified (`crates/server/tests/perf_budget.rs`).
- UI lint, unit, production build, SDK (51 tests), VS Code extension (3 tests), and contract drift gates all passed.