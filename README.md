# Verk

[![License: MIT](https://img.shields.io/badge/License-MIT-0d9488.svg)](LICENSE)
[![Rust](https://img.shields.io/badge/Rust-2024-000000.svg)](https://www.rust-lang.org)
[![Tauri v2](https://img.shields.io/badge/Tauri-v2-0d9488.svg)](https://v2.tauri.app)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16%2B-0d9488.svg)](https://www.postgresql.org/)

**Build products with AI agents. Keep the context.**

Use one team per product, connect its repositories, and review results from your coding agents. On the desktop welcome screen, choose **Plan a temporary task** to draft work in memory. Sign in to save device tasks and run agents. **Try a sample workspace** provides a disposable walkthrough. The features described here follow the source tree. Check the release notes for your installer.

- **Today** brings together pending reviews, active claims, blockers and suggested work across teams.
- **Issue briefs** carry decisions, product documents, dependencies and earlier results into a new session.
- **Product memory** keeps the source, rationale, affected components and review history of decisions. Temporary constraints expire and replacements require confirmation.
- **Task plans** turn a checklist or agent proposal into linked subtasks after approval. Choose which steps can run in parallel and which must wait for another issue.
- **MCP Hub** connects trusted repositories, drafts guides from local manifests and checks which team the server serves.
- **Local Codex runs** start from a device task or a connected issue in a dedicated Git worktree. Review patches, annotate lines, open your editor or request a separate read-only review. An interrupted run can resume with retained files and fresh approval. Other editors connect through MCP.
- **Review requirements** control evidence for each product. Changed requirements invalidate handoffs, unresolved dependencies block new work and administrator exceptions require a recorded reason.

![Today with two sample teams, a submitted result and an active claim](site/assets/screenshots/today.png)

Read the [agent quickstart](docs/agent-quickstart.md) for the complete handoff and upgrade procedure.

### Try a feature from plan to review

In a connected workspace, create an issue with unchecked Markdown tasks such as “Add the export endpoint” and “Test duplicate exports.” Open **Session & decisions → Task plans → Draft task plan**. Edit the acceptance criteria and dependencies, then save the draft. A signed-in administrator can review the proposed work and create the subtasks together.

After an agent submits work, **Session & decisions → Sessions** shows the reported outcome, progress, checks, risks and review feedback. Promote a finding to a decision and explain why it matters. **Documents → Product memory** shows the team's decisions and proposed changes. A future session can read the current guidance through MCP.

Verk runs the desktop UI and API on your computer. For a connected workspace, sign in with Google, paste a direct PostgreSQL URL and an S3 bucket URL, and authorize the bucket once. Choose **Remember my workspace across devices** to open it on another trusted computer with just the same Google account. A full quit requires Google sign-in again. Without a saved Drive profile, enter both URLs after each launch. For a fresh start, choose **Create a new workspace** with an empty database. Use **Account → Manage workspaces** to switch between installations with the same Google account. See [workspace management and recovery](docs/cloud.md#start-fresh-switch-or-remove-a-workspace) before resetting or deleting any workspace. Changes go straight to the connected database. The connected workspace needs a working connection. Device tasks stay separate until you choose to copy one into a team.

[Setup, privacy, recovery and developer instructions](docs/cloud.md) · [Storage decision](docs/decisions/0029-personal-postgres.md)

This release starts with an empty PostgreSQL database. Existing SQLite installations stay untouched and their data is not imported.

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
│ db (crates/db): PostgreSQL + private S3         │
└─────────────────────────────────────────────────┘
```

### Workspace Layout

- `crates/domain` — Pure domain models, enums, RBAC, guest scoping, search query parser, HMAC webhook signing, SSRF protection.
- `crates/db` — SQLx PostgreSQL pool, versioned schema, Rust trigger helpers and transaction boundaries.
- `crates/services` — All business rules across 12 feature areas (Auth/Sessions/API Keys/OAuth PKCE/TOTP 2FA/SCIM/SAML metadata, Teams & Invites, Issues/Board/Sub-issues/Drafts/Attachments/Relations, Workflow/Triage/Automations, Views/Favorites/PostgreSQL Search, Cycles/Projects/Phases/Initiatives/Roadmap/Releases, Knowledge & Yjs Docs, Customers & Inbox, Reporting/Dashboards/Audit, Agent Claims/MCP/GraphQL, CSV & Linear Import/Export, Webhooks & Operations).
- `crates/server` — Axum HTTP/WebSocket server on `127.0.0.1:23817` (`Host`/`Origin` CSRF guard, rate limiting, REST, Team & Linear GraphQL, Streamable HTTP MCP with `?tools=core|linear|readonly` & `idempotencyKey`, Yjs WebSocket collab, OpenAPI 3.1.0).
- `crates/cli` — `verk` CLI (`serve`, `doctor`, `backup`, `restore`, `migrate`, `diagnostics`, `export-types`, `setup-mcp`).
- `crates/desktop` — Tauri 2 native host (system tray & background mode, single-instance, window-state persistence, autostart, native notifications, `verk://` deep links, `CmdOrCtrl+Shift+V` quick-capture, multi-window, menus, one-click MCP setup, pre-upgrade backup and recovery key export).
- `ui/` — Vite + React 19 + Tailwind CSS v4 desktop SPA adhering to the Verk Design System (`styles/globals.css`).
- `sdk/` & `extensions/` — TypeScript API SDK and VS Code extension.

## Quick Start

Use Rust stable, Bun, and the native prerequisites for Tauri 2. [Configure a Google desktop OAuth client](docs/cloud.md#building-verk) before starting a development build. Have an empty PostgreSQL 16+ database and a private S3-compatible bucket ready.

```sh
bun --cwd ui install
bun --cwd ui build
cargo run -p verk-desktop
```

For the CLI, run `cargo run -p verk-cli -- login` in the repository root after building the UI. Open the one-use link locally, finish setup and keep this process running. The service binds to `127.0.0.1:23817`.

### CLI & Operations

```sh
cargo run -p verk-cli -- doctor                          # Integrity, FK & storage check
cargo run -p verk-cli -- backup --output ./verk.verkbackup   # Encrypted database and files
cargo run -p verk-cli -- restore ./verk.verkbackup        # Requires new targets, see docs/cloud.md
cargo run -p verk-cli -- diagnostics --output ./diag.zip    # Redacted zero-secret diagnostics ZIP
cargo run -p verk-cli -- setup-mcp --client cursor --team TEAM_ID --repo . # Preview a repository connection
cargo run -p verk-cli -- export-types --output ui/src/lib/generated-types.ts
```

### Verification Gates

Set up a disposable local `verk_test` database and `VERK_TEST_DATABASE_URL` as described in [the test instructions](docs/cloud.md#testing).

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
