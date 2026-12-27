# Release readiness

Status: BLOCKED

The current desktop candidate has no independent signed approval in this checkout.
The previous 55-task checklist and its completion claim are superseded by the
136-task [development plan](IMPLEMENTATION_PLAN.md). The [audit](PROJECT_STATUS_REPORT.md)
is a baseline. Neither file records acceptance of the current changes.

## What the checks establish

- `bun run check:status-plan` validates the task graph and historical mappings.
- `bun scripts/check-reference-inventory.mts --json` resolves the reference
  tag to the pinned commit and reports a source location for each inventory ID.
  The reference tag is available in this development checkout. The check reads
  Git blobs without executing old code. Domain events use service literals and
  the review decision branches because the tagged app has no closed event enum.
  These matches cannot demonstrate runtime behavior or discover every dynamic event.
- `bun scripts/compare-schema.mts` creates a fresh in-memory SQLite database
  and compares the 139 tagged Prisma models against the ordered migrations.
  It checks required columns, types, defaults, primary and unique keys, index
  field order, enum choices and foreign key actions. Desktop-only tables and
  columns are additive. String IDs are application-issued. Timestamps are UTC
  milliseconds. Boolean values use integers, arrays and JSON use text, and
  unsupported PostgreSQL search types use text. SQLite indexes and the FTS5
  mirror replace PostgreSQL GIN indexes. Matching indexed columns does not
  establish equivalent ranking, tokenization or query performance.
- `bun run contracts:check` compares live route, type and client contracts and
  verifies the structure of the historical 952-row parity snapshot. Structural
  coverage alone cannot certify any of those rows against a release commit.
- `bun run release:check` requires a clean checkout, matching release metadata,
  current approved evidence, and passing hardening, accessibility, installer and
  release reviews. Keep this decision blocked until reviewers have verified the
  candidate and recorded a new decision. Run the final qualification against the
  resulting immutable commit, including any changes to this file.

## Local results on 2026-12-27

The development worktree was based on `16773e3c5c45c09d5502da2d5bd852403e9d8bda`
with uncommitted changes. These are local results on Windows, separate from
the signed release evidence.

| Check | Result |
| --- | --- |
| Rust formatting, workspace Clippy with warnings denied, CLI build, native host check | Passed |
| Rust workspace excluding the native host | 112 passed. Two opt-in vault test functions were excluded from the default run. Both passed in the separate Windows vault check. |
| Native library and contract tests | 2 library and 8 contract tests passed |
| UI lint, type check, production build and unit tests | Passed, including 12 unit tests |
| Playwright on installed Chrome with the built CLI | 22 passed, including the editor extension using the real HTTP API and simulated editor services |
| SDK type check and tests, extension unit tests | Passed, with 51 SDK and 4 extension tests |
| Plan, schema, packaging and evidence tests | 10 tests passed. The tagged source and schema checks, generated contracts and desktop input inspection passed. |
| Release preflight | Blocked. The checkout is dirty, the evidence catalog targets an older commit, the release review is blocked and independent signed approval is absent. |

Unfinished work also includes the full identity-provider flows, source import
and restoration, broader API and client parity, organization and extension
workflows, delegated agent controls, scale trials and cross-platform release
qualification. The plan remains the authoritative backlog. No percentage of
completion can be inferred from the local test totals.

## Development verification map

Use these checks to reproduce the current work. A row describes tested scope,
not acceptance of all the tasks listed in that row.

| Plan area | Reproducible checks | Outstanding qualification |
| --- | --- | --- |
| T001?T005, T011, T022 | `bun run check:status-plan`, the source and schema checks above, `bun test scripts/compare-schema.test.ts scripts/read-plan.test.ts` | Reproduce the reference app in isolation and run equivalent authenticated journeys |
| T015, T017, T035 | `cargo test -p verk-server --test knowledge_contract` and `ui/e2e/knowledge.spec.ts` | Extended offline, interrupted-write and cross-process trials |
| T023?T025, T099 | `cargo test -p verk-services --lib native_key_survives_a_cold_process -- --ignored`, `cargo test -p verk-server --test hardening` | Repeat vault qualification on macOS and Linux and review all diagnostic artifacts |
| T027?T029, T041 | `cargo test -p verk-services --test jobs_contract`, `cargo test -p verk-server --test oauth_and_roadmap`, `ui/e2e/password-reset.spec.ts` | Qualify the trusted mail relay, replay after host interruption and recurring effects |
| T036, T048, T083 | `cargo test -p verk-server --test planning_contract`, `ui/e2e/planning.spec.ts` | Broader portfolio and release management, capacity and dependency detail |
| T037, T071 | `cargo test -p verk-server --test inbound_and_mcp`, `ui/src/pages/WorkspaceExtrasPages.test.tsx` | External requester lifecycle and approvals |
| T069, T070, T095 | `ui/e2e/workspace.spec.ts`, `ui/e2e/editor-extension.spec.ts`, `cargo test -p verk-desktop --lib`, `bun run --cwd extensions/vscode test` | Real VS Code host, renamed aliases and installed protocol handling on each OS |
| T102, T104, T106 | `bun test scripts/package-inputs.test.ts scripts/evidence.test.ts scripts/installer-matrix.test.ts`, `ui/src/components/AppUpdater.test.tsx` | Installer trials, signed binaries, negative update trials on installed builds and independent review |

Run the UI tests with `bun run --cwd ui test` and the browser specifications with
`bun run --cwd ui test:e2e`. Tests that require an unlocked native credential vault
use a synthetic profile. The test deletes its own entry after verifying recovery
from another process. The local browser test uses debug port 23819 and an isolated
mailbox fixture. Production remains bound to 127.0.0.1 on port 23817.

## Qualification package

Use an independent qualification run. Supply its numeric run ID as
`VERK_EVIDENCE_RUN`, an Ed25519 SPKI PEM verification key as
`VERK_EVIDENCE_PUBLIC_KEY`, and the absolute local artifact directory as
`VERK_EVIDENCE_DIR`. In CI the protected desktop-release environment provides
the run ID and public key. The workflow downloads `verk-evidence-<commit>` from
that run. Keep the signing key outside the build, repository and artifact.

The top level contains the exact signed UTF-8 bytes of `candidate.json`, its
raw detached Ed25519 signature in `candidate.sig` and every referenced result
file. The verifier is [scripts/evidence.mts](../../scripts/evidence.mts).

| Field | Required value |
| --- | --- |
| schemaVersion, approved | Integer 1 and boolean true |
| commit, reference | Full release SHA and resolved legacy SHA from the ledger |
| version, run | Exact release version without v and the independent run ID as strings |
| results | Array with a unique id per prerequisite task and evidence catalog entry |
| Result fields | id, artifact (flat filename), sha256 (lowercase hex), command, testName, platform, coveredRowIds (array), exitCode (zero) |

The release workflow prepares a `verk-candidate-<commit>` artifact on a build
run. Test those exact files. For each format and journey listed by
`bun scripts/desktop-smoke.mts --matrix`, include a signed result with id
`installer-<format>-<journey>`, platform from the matrix and testName equal
to the journey. Each artifact must be a distinct JSON record containing
`platform`, `journey`, `package` (filename), `packageSha256`, `status`
(`passed`) and `log` (nonempty, redacted trial output). A skipped trial blocks
promotion. The qualification run ID must differ from the promotion run ID.

For promotion, dispatch the workflow at the same main commit with
`candidate_run` set to the original build run ID and `version` set to its
resolved version. This retrieves the tested bytes without rebuilding.
Include a result with id `packages` for the approved
`SHA256SUMS`. The release job recomputes the checksums and requires byte equality
before publication. Rebuilding a different binary invalidates that approval.
The updater also requires `TAURI_SIGNING_PUBLIC_KEY` and
`TAURI_SIGNING_PRIVATE_KEY` in the signing environment. Verify platform signing,
install, rollback and post-write data recovery independently on all supported
systems. No local smoke run certifies another operating system.

See the [cutover](../runbooks/desktop-cutover.md), [macOS signing](../runbooks/macos-signing.md),
[Windows signing](../runbooks/windows-signing.md) and [recovery](../runbooks/backup-restore.md) procedures.

## Tracked local data

`git ls-files .data` lists 1,908 paths. The history for `.data/db/PG_VERSION`
points to `dff08da66e3436f1814427f028b81ebb7b69b915`. Its subject describes
removal of the PGlite trial, but the tracked data remains. Treat these files
as private. Owner disposition is outstanding. No files were opened for
content review or removed. Do not distribute a repository archive.
Both native CI and the release build inspect the explicit Tauri resource
inputs before packaging. Inspection of an extracted final installer is
still required for each platform.
