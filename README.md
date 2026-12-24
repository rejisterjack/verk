# Verk

[![License: MIT](https://img.shields.io/badge/License-MIT-0d9488.svg)](LICENSE)
[![Rust](https://img.shields.io/badge/Rust-2024-000000.svg)](https://www.rust-lang.org)
[![Tauri v2](https://img.shields.io/badge/Tauri-v2-0d9488.svg)](https://v2.tauri.app)
[![SQLite](https://img.shields.io/badge/SQLite-WAL%20%2B%20FTS5-0d9488.svg)](https://sqlite.org)

**Local-first desktop issue tracking with a built-in MCP server, GraphQL API, and Yjs collaborative docs — powered by Rust, SQLite, Vite + React 19, and Tauri 2.**

No Docker, no Postgres, no cloud account required. Every issue, project, cycle, document, customer request, and attachment lives in a single local SQLite database and file folder on your machine while exposing the full REST, GraphQL, and Streamable HTTP MCP API on `http://127.0.0.1:23817` for AI coding agents, CLI workflows, and your browser.

> Looking for the legacy Next.js + Prisma + Postgres web version? It is preserved at git tag [`v0.1.0-reference`](https://github.com/rejisterjack/verk/tree/v0.1.0-reference).

## Architecture

```
┌────────────── Tauri 2 (crates/desktop) ─────────┐
│ WebView: Vite + React 19 SPA (ui/)              │
│   tray · notifications · verk://                │
│          │                                      │
│          ▼ http://127.0.0.1:23817               │
│ axum (crates/server): REST · GraphQL · MCP · WS │◄── AI agents, CLI, browser
│          ▼                                      │
│ services (crates/services): domain rules & jobs │
│          ▼                                      │
│ db (crates/db): SQLite (WAL + FTS5) + files     │
└─────────────────────────────────────────────────┘
```

### Workspace Layout

- `crates/domain` — Pure domain models, enums, RBAC, guest scoping, FTS5 query parser, HMAC webhook signing, SSRF protection.
- `crates/db` — SQLite WAL pool (serialized `BEGIN IMMEDIATE` writer + concurrent readers), 139-table + 315-index + FTS5 + CHECK migration, 6 Rust trigger groups, hot `VACUUM INTO` backups, integrity & crash-recovery checks.
- `crates/services` — All business rules across 12 feature areas (Auth/Sessions/API Keys/OAuth PKCE/TOTP 2FA/SCIM/SAML metadata, Teams & Invites, Issues/Board/Sub-issues/Drafts/Attachments/Relations, Workflow/Triage/Automations, Views/Favorites/FTS5 Search, Cycles/Projects/Phases/Initiatives/Roadmap/Releases, Knowledge & Yjs Docs, Customers & Inbox, Reporting/Dashboards/Audit, Agent Claims/MCP/GraphQL, CSV & Linear Import/Export, Webhooks & Operations).
- `crates/server` — Axum HTTP/WebSocket server on `127.0.0.1:23817` (`Host`/`Origin` CSRF guard, rate limiting, REST, Team & Linear GraphQL, Streamable HTTP MCP with `?tools=core|linear|readonly` & `idempotencyKey`, Yjs WebSocket collab, OpenAPI 3.1.0).
- `crates/cli` — `verk` CLI (`serve`, `doctor`, `backup`, `restore`, `migrate`, `diagnostics`, `export-types`, `setup-mcp`).
- `crates/desktop` — Tauri 2 native host (system tray & background mode, single-instance, window-state persistence, autostart, native notifications, `verk://` deep links, `CmdOrCtrl+Shift+V` quick-capture, multi-window, menus, one-click MCP setup, pre-upgrade backup & rollback).
- `ui/` — Vite + React 19 + Tailwind CSS v4 desktop SPA adhering to the Verk Design System (`styles/globals.css`).
- `sdk/` & `extensions/` — TypeScript API SDK and VS Code extension.

## Status

The rewrite does **not** yet match the old web app. Missing: passkeys, SAML, GitHub, Google and OIDC sign-in, auto-update and installer code signing. MCP exposes fewer tools. Parity with the old app has not been verified: no row in [docs/parity.md](docs/parity.md) is mapped to a test.

## Quick Start

### Prerequisites

- **Rust** (stable toolchain, 2024 edition)
- **Bun** (`>= 1.4`) for the Vite frontend (`ui/`)
- For native Tauri 2 desktop installers: platform WebView prerequisites (Windows: VS 2022 C++ Build Tools + WebView2; macOS: Xcode CLT; Linux: `libwebkit2gtk-4.1-dev`).

### Run Locally

```sh
# 1. Build the Vite desktop UI
bun --cwd ui install
bun --cwd ui build

# 2. Start the embedded Rust server on http://127.0.0.1:23817
cargo run -p verk-cli -- serve
```

Open `http://localhost:23817` and register your first local account (Verk never seeds default credentials — ADR 0016).

### CLI & Operations

```sh
cargo run -p verk-cli -- doctor                          # Integrity, FK & storage check
cargo run -p verk-cli -- backup --output ./verk-backup.db   # Hot SQLite backup
cargo run -p verk-cli -- restore ./verk-backup.db        # Safe restore with pre-restore copy
cargo run -p verk-cli -- diagnostics --output ./diag.zip    # Redacted zero-secret diagnostics ZIP
cargo run -p verk-cli -- setup-mcp --client cursor --api-key verk_... --write# One-click MCP configuration
cargo run -p verk-cli -- export-types --output ui/src/lib/generated-types.ts
```

### Verification Gates

```sh
cargo fmt --all -- --check
cargo clippy --workspace --exclude verk-desktop --all-targets -- -D warnings
cargo test --workspace --exclude verk-desktop
bun --cwd ui build
```

## Documentation

- [Desktop User & Operator Guide](docs/desktop-user-guide.md)
- [Desktop Rewrite Plan](docs/desktop-plan.md) & [ADR 0028](docs/decisions/0028-rust-desktop-rewrite.md)
- [Parity Inventory](docs/parity.md)
- [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Changelog](CHANGELOG.md)