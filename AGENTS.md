# Verk — agent working guide

Verk is a desktop application built with Rust, PostgreSQL, private S3 storage, a Vite + React 19 SPA (`ui/`), and a Tauri 2 native host (`crates/desktop`). See [ADR 0029](docs/decisions/0029-personal-postgres.md) and [the current operating guide](docs/cloud.md) for storage and sign-in. The original desktop architecture is defined in [ADR 0028](docs/decisions/0028-rust-desktop-rewrite.md) and [`docs/desktop-plan.md`](docs/desktop-plan.md). The legacy Next.js/Prisma/Postgres web version is preserved at git tag `v0.1.0-reference`.

## Architecture & Workspace Rules

- **Strict one-way crate DAG**: `crates/{desktop,cli} -> crates/server -> crates/services -> crates/db -> crates/domain`. Never invert dependencies.
- **Loopback-only local server**: `crates/server` binds strictly to `127.0.0.1:23817`. Both the Tauri WebView and local browsers/agents/CLI talk to the same HTTP/WS API on port `23817`. Tauri IPC commands in `crates/desktop` are strictly for native desktop features (tray, autostart, notifications, file dialogs, deep links, quick capture, MCP setup, upgrade rollback).
- **PostgreSQL storage** follows [ADR 0029](docs/decisions/0029-personal-postgres.md). Use versioned migrations under `crates/db/postgres` and isolate tests in a disposable local `verk_test` database. Keep network requests to S3, Google and integration providers outside database write transactions. Preserve existing SQLite files.
- **Historical SQLite write invariants (`crates/db`)**:
  - `PRAGMA foreign_keys = ON`, WAL mode, `busy_timeout = 10s`.
  - Single serialized writer connection (`Database::with_write_tx` using `BEGIN IMMEDIATE`) + concurrent reader pool.
  - **Never** perform network I/O inside a SQLite write transaction.
- **Domain storage invariants** apply across releases.
  - IDs are text; timestamps are UTC integer milliseconds; enums are text with `CHECK` constraints.
  - Maintain the 6 Rust trigger functions in `crates/db/src/triggers.rs` whenever mutating issues, cycles, notifications, progress links, or search documents.
  - The database is **never seeded** (ADR 0016): a fresh database stays empty until the user signs in and completes setup.
- **API & Domain invariants**:
  - Optimistic concurrency (`If-Match` / `revision` → `409 Conflict`) applies to issue and document writes.
  - `PATCH /api/teams/{id}/issues/{id}` routes `{status, order}` (≤2 business keys) to `reorder_issue` (which re-pairs `workflowStatusId`). Never add unrelated keys to reorder payloads.
  - Domain events (`crates/services/src/events.rs`) run isolated handlers in deterministic order (`search-index -> webhooks -> notifications -> automations`), with automations running last and synchronously.
  - Never leak credentials, password hashes, API keys, service-account tokens, or webhook secrets in logs, diagnostics JSON, or redacted diagnostics ZIP bundles.

## Design System (non-negotiable)

The canonical reference is the **"VERK DESIGN SYSTEM" header at the top of `styles/globals.css`** (mirrored in `ui/src/styles/globals.css`):

- **Colors**: Use semantic utilities only (`bg-background/surface/overlay/default`, `text-foreground/muted`, `border-separator`, `bg-accent/text-accent`, `text-danger/warning/success`). Never use raw hex, `oklch()` literals, or Tailwind palette classes (`gray-*`, `blue-*`, etc.) in components.
- **Radius**: `rounded-md` (6px controls) · `rounded-lg` (8px cards) · `rounded-xl` (12px panels/dialogs) · `rounded-full` (true pills only).
- **Accessibility**: Maintain ≥ 4.5:1 WCAG AA contrast in both light and dark themes.

## Verification Gates — run before declaring work done

```sh
cargo fmt --all -- --check
cargo clippy --workspace --exclude verk-desktop --all-targets -- -D warnings
cargo test --workspace --exclude verk-desktop
bun --cwd ui build
```

When native Tauri prerequisites (MSVC Build Tools on Windows, Xcode CLT on macOS, WebKitGTK on Linux) are installed, also verify `cargo check -p verk-desktop`.