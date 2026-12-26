# ADR 0027 — Asks, Reviews and coding agents are in scope

- **Status**: accepted
- **Date**: 2026-12
- **Supersedes**: the scope exclusions in
  [linear-parity-matrix.md](../linear-parity-matrix.md) section 10 and decision
  D8 of [linear-replacement-plan.md](../linear-replacement-plan.md), as to
  Asks, native apps, the review agent, coding agents and the agent platform.
  The native-app half is recorded in [ADR 0026](0026-installed-clients-beside-the-pwa.md).

## Context

The first replacement plan excluded everything Linear hosts rather than ships:
Asks, the native apps, the Review agent, the cloud coding agent and the agent
platform. The [master plan](../linear-master-plan.md) widened the goal to a
complete, independent replacement, and a team that files requests through Asks
or reviews code in Linear cannot leave while those are missing. Verk already
holds the primitives — a public intake form ([`lib/services/asks.ts`](../../lib/services/asks.ts))
and an agent's lease on an issue ([`lib/services/agent-claims.ts`](../../lib/services/agent-claims.ts)).

## Decision

- **In scope, as self-hosted equivalents:**
  - **Asks** — authenticated and public request portals with templates,
    verification, routing, replies and progress notifications (`D34`).
  - **Reviews** — a connected code-review workspace backed by the Git provider
    (`D35`), plus a review agent whose findings attach to a revision (`D39`).
  - **Coding agents** — isolated execution that ends in a pull request a person
    merges (`D38`), and the agent-client operations that drive it over API and
    MCP (`D39`).
  - **Installed clients** — per ADR 0026 (`D40` to `D42`).
- **Still out of scope:** Linear's brand assets, icons and copy; anything
  Linear ships after the pinned reference date (re-diffed instead); operating a
  commercial multi-tenant SaaS with subscription billing, which is a separate
  deployment initiative and never a dependency of a self-hosted install.
- **These are Verk's own implementations**, not a client of Linear's hosted
  services. No required workflow may depend on a live Linear subscription.

## Consequences

- Human control is part of the decision, not a tuning option. A coding agent
  may open a pull request and can never merge or deploy. A review finding can
  suggest and can never approve. Model output is a proposal until a person
  accepts it, and core tracking runs with no model credentials configured.
- Every agent surface is bound to the current repository grant and head
  revision: a stale approval cannot authorise a later revision, and the
  provider's permissions, checks and merge policy stay authoritative.
- Priority is unchanged — these sit at P2 in the
  [remaining-work plan](../linear-remaining-development.md), promoted when a
  workspace actively uses them — but they remain in scope for full replacement,
  so "out of scope" can no longer close a row.
- The scope is larger and depends on external inputs (platform accounts,
  provider sandboxes). A missing sandbox leaves a connector visibly
  unverified rather than silently done.
