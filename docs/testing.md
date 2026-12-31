# Testing Verk Desktop

Run commands from the repository root using stable Rust with rustfmt and Clippy, Bun 1.4.5, Docker, and the native Tauri prerequisites for your platform. Fetch the repository tags for the contract and reference checks. [Desktop CI](../.github/workflows/desktop.yml) runs on pushes to `main`. Run checks locally before merging.

## Prepare a checkout

```sh
(cd ui && bun install --frozen-lockfile && bunx playwright install chromium)
(cd sdk && bun install --frozen-lockfile)
cargo build --locked -p verk-cli
```

On Linux CI, install Chromium with `bunx playwright install --with-deps chromium`. Build the CLI again after Rust changes if using the prebuilt test server.

## Run the core and browser suites

Use a disposable local database named `verk_test`. Never supply workspace credentials or a personal database. This example uses a subshell and stops only the temporary container it starts. The CI database matrix covers PostgreSQL 16 and 17.

```sh
(
  set -eu
  cid=$(docker run -d --rm -p 127.0.0.1:25434:5432 \
    -e POSTGRES_USER=verk_test -e POSTGRES_PASSWORD=verk_test \
    -e POSTGRES_DB=verk_test postgres:17-alpine)
  trap 'docker stop "$cid" >/dev/null' EXIT
  for i in $(seq 1 30); do
    if docker exec "$cid" pg_isready -h 127.0.0.1 -U verk_test -d verk_test; then break; fi
    sleep 1
  done
  docker exec "$cid" pg_isready -h 127.0.0.1 -U verk_test -d verk_test
  export VERK_TEST_DATABASE_URL='postgresql://verk_test:verk_test@127.0.0.1:25434/verk_test?sslmode=disable'
  export VERK_E2E_USE_BUILT_CLI=1
  cargo fmt --all -- --check
  cargo clippy --workspace --exclude verk-desktop --all-targets -- -D warnings
  cargo test --workspace --exclude verk-desktop
  bun --cwd ui lint
  bun --cwd ui test
  bun --cwd ui build
  cargo check -p verk-desktop
  cargo test -p verk-desktop
  (cd ui && bunx playwright test)
)
```

The browser suite uses the debug CLI on `127.0.0.1:23819` with a temporary data directory and the built UI. Leave this port free. The installed app uses port 23817. For a focused run, replace the Playwright command inside the subshell with `(cd ui && bunx playwright test e2e/qa-regressions.spec.ts e2e/cloud-setup.spec.ts)`. Inspect failures in `ui/test-results` and `ui/playwright-report`. Treat traces as private.

For a second browser engine, install WebKit with `(cd ui && bunx playwright install webkit)`. Inside the same subshell run `(cd ui && VERK_E2E_WEBKIT=1 bunx playwright test e2e/qa-regressions.spec.ts)`. This checks the browser engine separately from the packaged native app.

Run `bun --cwd ui test:a11y` in the same test environment for the accessibility and Lighthouse checks. The explicit load test in CI is `cargo test -p verk-server --test perf_budget postgres_target_scale -- --ignored --nocapture`. It creates 100,000 issues and a million activity records. Use an isolated machine for performance measurements.

## Check contracts and packaging

```sh
bun --cwd sdk typecheck
bun --cwd sdk test
bun run contracts:check
bun test scripts/read-plan.test.ts scripts/release-workflow.test.ts scripts/evidence.test.ts scripts/package-inputs.test.ts scripts/installer-matrix.test.ts
```

For a GitHub-enabled installer, set the public Actions variables `VERK_GITHUB_APP_CLIENT_ID`, `VERK_GITHUB_APP_SLUG` and `VERK_GITHUB_APP_ID` from the [GitHub App registration](integrations/github-gitlab.md). Keep private keys and client secrets out of these variables. Check device authorization, repository sync, revocation and reconnect using a private test repository. With no client ID, verify the connection control is disabled and MCP Hub remains available.

## Verify the candidate before distribution

Use a dedicated test account, database and private bucket for native testing. Exercise sign-in and restore, two teams with independent Quick Capture drafts, keyboard navigation after task approval, and an interrupted cleanup followed by reconnect. Verify the backup is available on the originating computer. Never test reset or deletion in a live workspace.

Check a packaged upgrade from the previous installer on every target. Cover unavailable feeds, offline checks, invalid signatures, backup failure and rollback. A local build without a signed feed should offer manual release discovery. A signed build must block installation when verification fails.

Run `bun run release:check` against a clean candidate with the exact commit and artifact hashes, platform signatures and independently signed qualification evidence. Review [release readiness](status/RELEASE_READINESS.md) and the [installer workflow](../.github/workflows/release-desktop.yml). A passing local suite alone cannot qualify a stable release.
