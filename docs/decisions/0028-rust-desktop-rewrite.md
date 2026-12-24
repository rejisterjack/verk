# ADR 0028 — Verk becomes a local-first desktop app with a Rust backend

- **Status**: accepted
- **Date**: 2026-12
- **Supersedes**: [ADR 0001](0001-vercel-neon-only-no-docker.md) as to where the
  server runs and what it is built with; [ADR 0014](0014-optional-container-packaging.md)
  and [ADR 0015](0015-object-storage-is-a-driver.md) as to packaging and file
  storage; [ADR 0026](0026-installed-clients-beside-the-pwa.md) as to what an
  installed client is. Amends [ADR 0008](0008-one-services-layer.md) as to the
  language of the services layer.

## Context

Verk is a Next.js application on Vercel with Postgres on Neon. That shape needs
an account on two platforms, a hosted database and a network connection for
every page. The goal is now a desktop app that runs on one computer, keeps its
data there and needs no Node server, Next.js, Prisma, Postgres, Docker, Vercel
or cloud storage.

The TypeScript services are the product's behaviour, written and tested over
many months. The plan is to keep that behaviour and every public contract, and
to change what the app runs on. The plan itself is
[`docs/desktop-plan.md`](../desktop-plan.md): architecture, design rules, phases
0–7 and the rules for AI agents.

## Decision

- **The backend is rewritten in Rust.** One workspace of crates — `domain`,
  `db`, `services`, `server`, `desktop`, `cli` — with dependencies pointing one
  way. The TypeScript services and their tests are the specification: each is
  read before its Rust version is written.
- **The database is SQLite**, local to the app, with one writer and many readers.
  Behaviour that Postgres did through triggers, row locks and `SKIP LOCKED`
  becomes explicit code in the services, inside the same transaction.
- **The UI stays React**, moved from Next.js to Vite, with the components and
  design tokens reused. The server inside the app serves the same HTTP API to
  the WebView and to a browser, so there is one contract to test.
- **The desktop host is Tauri 2**, Windows first, then macOS and Linux. The
  server binds to loopback only.
- **Public contracts do not change**: REST paths, the GraphQL schema, MCP tool
  names and schemas, webhook payloads and signatures, canonical URLs, revision
  conflicts and permission and guest scoping.
- **The old application stays in the repository and stays usable until the
  rewrite is complete.** It is frozen: no new features, only fixes. The tag
  `v0.1.0-reference` is the version the rewrite is measured against.
- **The offline outbox and service worker are removed** in the new app, because
  the data is local. Revision checks stay, since people and agents still edit
  the same issue.

## Consequences

- ADR 0001's Vercel + Neon deploy, ADR 0014's container stack and ADR 0015's
  storage drivers describe the old application only. They stay in force for it
  until phase 7 of the plan deletes it.
- ADR 0008's rule — one services layer behind every surface — carries over to
  `crates/services`. Only the language changes.
- ADR 0026's installed hosts wrapped the web application. The new desktop app
  is the application, with a local server instead of a hosted one.
- ADR 0009 (the offline outbox) and ADR 0016 (the database is never seeded)
  still apply in spirit: the new database is never seeded either.
- The rewrite is large: about 51,000 lines of service code, 285 API handlers and
  108 server actions. Phase 2 proves the risky parts before the large work
  starts, and is the point to stop or change course.
- Each phase ends with a review by the owner, and each area of phase 4 ships
  working on its own.