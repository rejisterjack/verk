# Twelve-month roadmap completion

Code-development status as of 6 December 2026: **complete**. This records the
implemented product surface; release verification remains a separate activity.

| Month | Outcome                        | Implemented surface                                                                                                                                                                          |
| ----- | ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | Platform kernel                | Responsive application shell, authentication, team RBAC, issues, workflows, Prisma migrations and deployment foundation                                                                      |
| 2     | Correctness and parity         | Domain events and isolated handlers, durable jobs, releases, documents, sessions, diagnostics, structured logs and additive migrations                                                       |
| 3     | Workspace tenancy              | Mandatory workspaces, workspace membership and invites, strict team-content isolation, workspace administration and cross-workspace protections                                              |
| 4     | Search and knowledge           | Permission-aware search index, documents, customers, saved views, query language, GraphQL/MCP expansion and hot-path indexes                                                                 |
| 5     | Offline and realtime           | IndexedDB repositories and outbox for issues, comments, labels, reactions, relations, subscriptions, sub-issues and documents; conflict rebasing, SSE leadership and responsive PWA behavior |
| 6     | Analytics and portfolio        | Historical daily snapshots, WIP/throughput/cycle-time/aging/SLA reporting, business-hour calendars, analytics export, workspace portfolio and initiative management                          |
| 7     | Secure integrations            | AES-256-GCM integration credential vault with rotation metadata and workspace/team scoping                                                                                                   |
| 8     | Agent governance               | Scoped service accounts, one-time hashed tokens, approval policies, change proposals and team-membership review boundaries                                                                   |
| 9     | Intelligence and observability | pgvector semantic embeddings with lexical fallback, permission-aware similarity, durable embedding jobs, Sentry runtime instrumentation and error boundaries                                 |
| 10    | Platform ecosystem             | Public OpenAPI contract, typed TypeScript SDK and repeatable endpoint performance gate                                                                                                       |
| 11    | Operations and recovery        | Logical backup/restore tooling with checksums and destructive confirmation, recovery runbook, configuration diagnostics and migration drift enforcement                                      |
| 12    | GA hardening                   | Bun-native development and CI, patched dependency baseline, strict pgvector drift allowlist, API-key hot-path optimization, security-scoped search and production build integration          |

## Deliberate boundaries

Verk remains a single Next.js full-stack application deployed with Vercel and
Postgres/Neon. Payments, Redis, Docker, native desktop/mobile shells and automatic
pull-request merging are intentionally outside the product architecture. Optional
integrations remain disabled until their credentials are configured.

## Release verification

The implementation is complete independently of release certification. Unit, build,
browser, accessibility, load, backup-restore drill and deployment checks are tracked as
verification work rather than missing product functionality.
