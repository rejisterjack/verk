# Architecture decision records

Short, permanent records of the decisions that shape Verk — the **why** behind
the shape [docs/architecture.md](../architecture.md) describes. Each ADR is
immutable once accepted: to change a decision, add a new ADR that supersedes the
old one and update its status line.

## Index

| ADR | Decision | Status |
| --- | --- | --- |
| [0001](0001-vercel-neon-only-no-docker.md) | Vercel + Neon only — no Docker, no Redis | Accepted for the old application; superseded by 0028 as to where the server runs and what it is built with |
| [0002](0002-pwa-only-no-native-shells.md) | The installed PWA is the only client — no native shells | Superseded by 0026; its one-implementation and web-first-offline reasoning still applies |
| [0003](0003-additive-migrations.md) | Migrations are additive-only; removal takes three releases | Accepted |
| [0004](0004-domain-events-then-handlers.md) | Services record domain events; handlers consume them | Accepted |
| [0005](0005-workflow-status-vs-coarse-status.md) | Every issue carries a workflow status and a coarse status | Accepted |
| [0006](0006-optional-external-collaboration.md) | Realtime collaboration is a separate, optional process | Accepted |
| [0007](0007-mcp-idempotency-and-runs.md) | Every MCP write is idempotent; runs can be undone | Accepted |
| [0008](0008-one-services-layer.md) | One services layer behind UI, REST, GraphQL, MCP and sync | Accepted; amended by 0028 as to the language of the services layer |
| [0009](0009-offline-outbox-supersession.md) | The offline outbox: supersession, rebase-once, parked conflicts | Accepted |
| [0010](0010-staged-rollout-flags.md) | New surfaces ship behind opt-in production flags | Superseded by 0011 as to the opt-in rule |
| [0011](0011-staged-surfaces-ga-opt-out-flags.md) | Staged surfaces are GA; their flags become opt-out kill switches | Accepted |
| [0012](0012-mcp-two-protocol-eras.md) | One MCP endpoint serves the modern and the legacy protocol, from one set of tools | Accepted |
| [0013](0013-agent-surface-contract.md) | The agent surface is a contract — output schemas, object results, error guidance — held by a test | Accepted |
| [0014](0014-optional-container-packaging.md) | Container packaging is optional and lives beside the Vercel deploy | Accepted for the old application; amended by 0016 as to seeding; superseded by 0028 as to packaging |
| [0015](0015-object-storage-is-a-driver.md) | Object storage is a driver, not a vendor: Vercel Blob or any S3-compatible store, always private on S3 | Accepted for the old application; superseded by 0028 as to file storage |
| [0016](0016-the-database-is-never-seeded.md) | The database is never seeded — every install starts empty | Accepted |
| [0017](0017-linear-drop-in-parity.md) | Verk targets Linear drop-in parity; extras are flagged or hidden, migrations stay additive | Accepted; its single-state idea is narrowed by 0018 |
| [0018](0018-workflow-state-at-the-boundary.md) | Linear's workflow vocabulary (Canceled, state type, Duplicate) is accepted and returned at the boundary; the stored two-field model stays | Accepted; refines 0005 |
| [0019](0019-mcp-oauth-dynamic-registration.md) | MCP hosts sign in with OAuth 2.1 and register themselves; grants expire, refresh and revoke | Accepted |
| [0020](0020-linear-shaped-graphql-schema.md) | A Linear-shaped GraphQL schema lives beside Verk's and is served at `/api/graphql` | Accepted |
| [0021](0021-workspace-credentials.md) | Workspace credentials; the raw `Authorization` header Linear's clients send | Accepted |
| [0022](0022-imports-keep-source-identifiers.md) | Imports keep the source's identifiers, creators and dates, and raise no events | Accepted |
| [0023](0023-linear-keymap-default.md) | The Linear keymap is the default; the classic one is a preference | Accepted |
| [0024](0024-canonical-linear-urls.md) | Linear-shaped URLs become canonical; `/t/…` redirects | Accepted |
| [0025](0025-virtualised-issue-list.md) | The issue list is virtualised with `@tanstack/react-virtual` | Accepted |
| [0026](0026-installed-clients-beside-the-pwa.md) | Installed Tauri and Capacitor clients ship beside the PWA, around one shared application | Accepted; supersedes 0002; superseded by 0028 as to what an installed client is |
| [0027](0027-asks-reviews-and-agents-in-scope.md) | Asks, Reviews, coding agents and the agent platform are in scope, with human control built in | Accepted; supersedes the parity matrix's section 10 and the replacement plan's D8 as to those exclusions |
| [0028](0028-rust-desktop-rewrite.md) | Verk becomes a local-first desktop app with a Rust backend, SQLite and the React UI in Tauri | Accepted; supersedes 0001, 0014, 0015 and 0026 in part, amends 0008 |
| [0029](0029-personal-postgres.md) | Personal PostgreSQL workspaces | Amended by 0030 |
| [0030](0030-google-only-desktop.md) | Google-only desktop sessions and encrypted device work | Accepted |

## Adding a decision

Copy the block below into `NNNN-slug.md` (next free number), fill it in, add a
row to the index above, and link it from the relevant section of
[architecture.md](../architecture.md) when it explains current structure.

```markdown
# ADR NNNN — Title

- **Status**: proposed | accepted | superseded by NNNN
- **Date**: YYYY-MM

## Context

The forces at play — what made a decision necessary.

## Decision

What was decided, in present tense, with links to the code that embodies it.

## Consequences

What gets easier, what gets harder, and what a future change must keep in mind.
```