# Developing Verk

Read the repository AGENTS.md, docs/cloud.md and ADRs 0028 and 0029. Follow the current product code and nearby tests.

## Architecture

- The Tauri 2 host in crates/desktop and the CLI in crates/cli share the Rust server. HTTP and WebSocket requests stay on 127.0.0.1 port 23817. Native IPC handles desktop functions.
- Keep the dependency order from desktop and CLI to server, services, db and domain. REST, GraphQL and MCP share service authorization and business rules.
- The Vite and React client lives in ui/src. Read the design system at the top of ui/src/styles/globals.css. Check keyboard focus, contrast and both themes.
- PostgreSQL migrations live in crates/db/postgres. Register each migration in crates/db/src/pool.rs. A new database starts empty. Preserve historical SQLite files. Use private S3 storage. Keep network operations outside database write transactions.
- Personal setup uses Google sign-in and the Drive key. Preserve restrictions on alternative sign-in routes. Never write credentials to logs or diagnostic bundles.

## Integrity and verification

Preserve effective credential roles and team and project boundaries. Use If-Match or revision for issue and document writes and handle 409 conflicts. Issue reorder requests contain only status and order as business keys. Preserve workflow status pairing. Keep event handlers isolated and synchronous automations last.

Use an isolated local verk_test database for tests. Keep test credentials out of source control. Run the repository checks from its root.

```sh
cargo fmt --all -- --check
cargo clippy --workspace --exclude verk-desktop --all-targets -- -D warnings
cargo test --workspace --exclude verk-desktop
bun --cwd ui build
bun --cwd ui lint
bun --cwd ui typecheck
bun --cwd ui test
bun --cwd sdk typecheck
bun --cwd sdk test
bun run contracts:check
```

When native prerequisites are installed, run `cargo check -p verk-desktop`. Verify affected browser journeys and check packaged behavior separately before release.
