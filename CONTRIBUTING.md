# Contributing to Verk

Verk runs on the desktop with a Rust backend, PostgreSQL, S3, a Vite + React 19 UI, and a Tauri 2 shell. Read [AGENTS.md](AGENTS.md) for the architecture rules and invariants.

## Setup

Use stable Rust and Bun 1.4+. Follow the [Google desktop and PostgreSQL setup guide](docs/cloud.md) for development and isolated test databases. The native app also needs the platform prerequisites in [docs/desktop-user-guide.md](docs/desktop-user-guide.md).

```sh
bun --cwd ui install
bun run build:ui
cargo run -p verk-cli -- login
bun run dev:server      # http://localhost:23817
bun run build:desktop   # native app and installer
```

## Checks

```sh
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
bun --cwd ui build
```

## Pull requests

Open pull requests against `dev`. Keep each one focused, add tests for behavior changes, and update the docs and [CHANGELOG.md](CHANGELOG.md) where the change is visible. Commit messages follow `feat(scope): ...`, `fix(scope): ...`, `docs: ...`.

## Reporting security issues

Do not open a public issue for a security problem. See [SECURITY.md](SECURITY.md).
