# Verk GA candidate checklist

**Decision: No-go.** This is the active acceptance record for the expanded release; the [launch-readiness report](launch-readiness-2026-12-17.md) is historical evidence, not candidate sign-off.

- Local branch: `rc/ga`, based on `56a5db009fb2fe62523b6c799cad5d987dd500af`. Remote tips verified: `dev` at the same commit and `main` at `0b985c1346ca9c587f60631a020dcb937597c872`. Main's exclusive merge has no tree changes from its dev parent; a trial merge produced the dev tree without conflicts. Refresh and recheck before promotion.
- Verified local candidate: `a528699d1eaf6de5547c758f903bada931b9535b` (local `dev` and `rc/ga` at verification). Hosted deployment ID and hosted migration version are pending. Do not reuse evidence for a different artifact.
- Required kickoff decisions (open): version, release approver, staging/provider owners, supported hosting plans, previous deployment to roll back to, RTO/RPO, alerts and thresholds, maintenance observation window, and support/incident owner.
- Staging target: **not assigned**. The hosted rehearsal needs an isolated Vercel project and Neon database or branch, a disposable storage restore target, and operator access. Do not substitute production or paste secrets into this record.

## Local evidence — 2026-12-17

- Working tree on `rc/ga` (not a committed release artifact): TypeScript and Prisma schema validation passed; changed-file ESLint reported 0 errors and 126 warnings; Vitest passed 1,254 tests across 135 files. `git diff --check` passed.
- Proposal and phase tests exercise authorization and guarded mutations with mocked dependencies. PostgreSQL concurrency and transaction behavior, authorization across entry points, and independent review are not yet certified. A read-only query found no proposals in the existing local database; this says nothing about hosted data.
- Chrome DevTools attached successfully after the initial profile conflict. The existing `verk-app` container at `http://localhost:23817` returned HTTP 200 and showed older launch copy, not the `rc/ga` wording. Desktop Lighthouse snapshot: 38 checks passed, none failed, and accessibility, best practices, SEO, and agentic browsing each scored 100. This is a baseline for the existing app, not candidate sign-off.
- Local candidate browser smoke: the production Docker image `verk-rc-ga-browser:local` built from the `rc/ga` working tree; migrations applied to a fresh, isolated PostgreSQL 17 database. Chrome DevTools verified HTTP 200 and the updated launch copy, registration, password sign-in, team creation, and issue creation. The test issue appeared on the board in Backlog, moved to Todo with the keyboard, and remained in Todo after a cache-bypassing reload. A read-only PostgreSQL query independently confirmed `TODO`. Candidate desktop landing Lighthouse snapshot passed all 38 checks (100 in all four measured categories). Pointer drag, offline, and mobile coverage remain open. The original local app was restored and returned HTTP 200; no test writes went to its database.
- Isolated PostgreSQL 17 recovery rehearsal: applied all 67 Prisma migrations, took a custom-format `pg_dump`, and restored it into a separate empty database in the disposable container. Source and restore matched on migration count, public table count (99), the synthetic fixture checksum, and pgvector version. `prisma migrate status` confirmed the restored database was up to date. This verifies a local logical restore only, not hosted recovery, object storage, application read-back, or RTO/RPO.
- Built `verk-rc-ga:a528699` from the clean candidate checkout. Fresh migrations and `bun run db:drift` passed on disposable PostgreSQL 17; the only reported schema difference was the expected externally managed pgvector HNSW index.
- Refreshed the existing local Compose stack from `dev` at `a528699`: rebuilt the runtime and tools images and recreated `init`, `app`, and `cron` without replacing PostgreSQL or object storage. Init found no pending migrations, did not seed the database, and confirmed the existing bucket. The app passed its health check at `http://localhost:23817/api/health`.
- No hosted install, upgrade, rollback, or restore was performed. Rehearsal requires an isolated staging project, database and storage, deployment access, and nominated owners. The production hold remains in effect.

## Handoff order

1. Review the local changes and record the exact committed candidate SHA. Obtain independent authorization review and verify proposal concurrency and phase transactions on PostgreSQL.
2. Assign the staging targets and owners. Rehearse a clean hosted install, upgrade from the production schema, compatible app rollback, and database and object-storage restore. Record the artifact, results, and recovery timings.
3. Finish the acceptance matrix below, attach reviewer sign-off, and keep production on hold until the release owner explicitly approves promotion and agrees on the observation window.

## Acceptance gates

| Gate | Owner role | Evidence needed | Disposition |
|---|---|---|---|
| V1 / hosted onboarding | Ops + QA | Four-variable empty install, migration logs, health, register → team → issue → board and persistence; time provider setup separately from first board; repeat with mail | Blocking; no hosted evidence |
| V2–V3 / account, teams, planning and views | QA + backend | Role and tenant matrix; board pointer/keyboard and list; cycles, analytics, import/export, triage, release, insight, roadmap, document and nested reply walks | Pending |
| Knowledge, phases and agents | Backend + security reviewer | Positive and negative target authorization on each entry point; proposal/revocation/flags, claim lifecycle, knowledge history and private assets | Blocking; independent review required |
| V4 / native MCP and public APIs | Integration owner | External client list/create/update/read-back, both protocol eras; REST/OpenAPI/SDK/GraphQL contracts and authorization | Pending |
| PWA and accessible UI | QA | Production install/upgrade, offline replay/conflicts/sign-out, DevTools and Lighthouse, keyboard, focus, narrow viewport and both themes | Pending |
| Providers and self-hosting | Ops + integration owners | Enabled, denied and disabled runs per advertised provider; empty Compose and private storage | Conditional; unsupported configurations must be disclosed |
| Maintenance, recovery and performance | Ops | Actual authenticated schedule, queue and webhook processing, snapshots, alerts; production-schema upgrade and app rollback; database/storage restore; CI, doctor and performance | Blocking |
| V5–V6 / launch assets | Product + maintainer | Anonymous repository and deploy links; sanitized walkthrough; verify pricing/eligibility and review privacy/support | Pending; no timing or cost guarantee |
| Production promotion | Release owner + ops | Explicit written approval, exact deploy SHA and migration evidence, critical smoke checks and full agreed observation window | Not authorized |

For sign-off, attach evidence per row with date, candidate SHA, environment, result and reviewer. Waivers cannot cover isolation, data loss or broken critical workflows. Stop on those failures, sustained errors/latency or missed required maintenance. Roll back only to a rehearsed compatible app version; suspected data loss requires a separate recovery decision. Do not replay old `APPROVED` proposals blindly: audit counts and compare intended effects to durable records before approving any repair.