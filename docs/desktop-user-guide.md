# Current desktop quick start

Use the [PostgreSQL setup and recovery guide](cloud.md) for the Google sign-in, Drive key, private S3 bucket and database. Start the desktop app or use `verk login` and keep the foreground process running. The local API listens on 127.0.0.1 port 23817. Use `verk doctor` to check infrastructure and `verk diagnostics --output verk-diagnostics.zip` to export a redacted summary. Changes require connectivity.

Open **Today** to review submitted work across products. Follow the [handoff guide](agent-quickstart.md) to connect a trusted repository, attach decisions and resume tasks.

Use `verk setup-mcp --client cursor --team TEAM_ID` to preview a client configuration. Supported profiles include cursor, claude, claude-code, codex, vscode, windsurf and postqode. Review the preview before using the optional `--write` switch. Prefer interactive OAuth. Protect any team key in the client's secret store. Use the [SDK guide](../sdk/README.md) for service calls.

For infrastructure recovery, create an encrypted archive with `verk backup --output workspace.verkbackup`. Restore only to a fresh database and an unused bucket following [the restore procedure](cloud.md#recovery-and-backups). For portable team content see [desktop workflows](desktop-workflows.md).

---

> **Historical SQLite edition** — The remainder of this document describes the former release. Preserve existing SQLite files. Use the linked PostgreSQL guide for current operations.

# Verk Desktop User & Operator Guide

Verk Desktop is a local-first issue tracker, project planner, and knowledge workspace powered by a Rust + SQLite backend (`crates/*`), a Vite + React 19 UI (`ui/`), and a Tauri 2 native shell (`crates/desktop`).

## Architecture at a glance

- **Zero external infrastructure required**: no Postgres, Docker, Redis, Node server, or cloud storage.
- **Local loopback server**: runs on `http://127.0.0.1:23817` (strict `Host` and `Origin` checks block other websites from reaching your local server).
- **Single-writer SQLite WAL database**: all 139 tables, 315 indexes, and SQLite FTS5 full-text search live in one local file (`verk.db`), with local attachments under `files/` and automatic pre-upgrade backups under `backups/`.
- **Never seeded**: a fresh database starts empty until you register your local account at `/register`.

## Data directory locations

| OS | Default data directory (`VERK_DATA_DIR`) |
|---|---|
| Windows | `%LOCALAPPDATA%\verk\Verk\data` |
| macOS | `~/Library/Application Support/dev.verk.Verk` |
| Linux | `~/.local/share/verk` |

## Desktop shortcuts & deep links

- **Global Quick Capture**: `Ctrl+Shift+V` (Windows/Linux) or `Cmd+Shift+V` (macOS) opens a compact always-on-top issue capture window from anywhere.
- **Command Palette**: `Ctrl+K` / `Cmd+K` searches issues via SQLite FTS5 and jumps to any view.
- **System Tray & Background Mode**: closing the main window hides Verk to the system tray so local API, GraphQL, and MCP connections stay live for your coding agents.
- **Deep links**: `verk://new`, `verk://issue/ENG-42`, `verk://t/<team>/issues`.

## Connecting coding agents (MCP)

Verk serves a Streamable HTTP MCP server at `http://localhost:23817/api/mcp` (and read-only at `/api/mcp/readonly`).

1. Open **Settings → API Keys, MCP & Desktop** and create a team API key (`verk_...`).
2. Click **Configure cursor / claude / codex / vscode / windsurf** for one-click setup, or run the headless CLI:

```sh
verk setup-mcp --client cursor --api-key verk_... --write
```

## Headless CLI commands

```sh
verk serve [--port 23817]        # Run the local HTTP/GraphQL/MCP server without a window
verk doctor                      # Verify SQLite integrity, foreign keys, and queue health
verk backup [--output file.db]   # Hot consistent SQLite backup (VACUUM INTO)
verk restore <backup.db>         # Integrity-checked restore (saves pre-restore copy first)
verk migrate                     # Apply SQLite migrations
verk diagnostics [--output zip]  # Export a redacted support ZIP (zero secrets)
verk export-types                # Regenerate ui/src/lib/generated-types.ts
```

## Building from source

### Prerequisites
- **Rust** (stable toolchain ≥ 1.85) + **Bun** (≥ 1.3)
- **Windows**: Visual Studio 2022 C++ Build Tools (`winget install Microsoft.VisualStudio.2022.BuildTools`)
- **Linux**: `libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf`

### Build commands
```sh
# 1. Build the Vite desktop UI
cd ui && bun install && bun run build && cd ..

# 2. Check, lint, and test Rust crates
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace

# 3. Build headless CLI or Tauri desktop app
cargo build --release -p verk-cli
bun run build:desktop
```

## Local account recovery and encrypted data

Verk listens on the IPv4 loopback interface on port 23817. A reset link opens
on the device running that profile. It expires after one hour. Changing the
password invalidates earlier links and signs out all sessions. After upgrading
from a version with unbound recovery tokens, request a new link.

An operator can configure a trusted HTTPS mail relay using `VERK_MAIL_ENDPOINT`
and `VERK_MAIL_TOKEN` before starting Verk. The endpoint receives a bearer-authenticated
JSON POST containing `to`, `template` (password-reset), `resetUrl` and
`expiresInMinutes`. It must deduplicate the `Idempotency-Key` header and return
a successful HTTP response only after accepting delivery. Disable request-body
and authorization logging. Redirects are rejected. A failed delivery is retried
at most ten attempts total, at least a minute apart. With no relay configured,
the request still returns the same response and the encrypted message waits
until expiry or a configured restart. No email is sent while offline.

Keep the original OS credential store and the profile together. The
`.master-key-id` file identifies the profile's vault entry. A file-backed
profile instead needs its private `.master-key`. When a deployment supplies
`CREDENTIAL_ENCRYPTION_KEY` or `AUTH_SECRET`, keep that value in its secret
manager across restarts. Losing the original key can make encrypted credentials
unrecoverable. Restore the original vault access or key before restarting.
A password reset cannot recover an encryption key. Never attach key files,
live databases, reset links or provider tokens to support requests.
