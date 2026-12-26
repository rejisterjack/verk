# ADR 0008 — One services layer behind UI, REST, GraphQL, MCP and sync

- **Status**: accepted — amended by [0028](0028-rust-desktop-rewrite.md) as to the language of the services layer
- **Date**: 2026-11

## Context

Verk exposes the same domain through React Server Components and server
actions, REST, GraphQL, the MCP server, automations, and the offline sync
engine. With logic in route handlers, every surface re-implements
authorization and validation slightly differently — the classic source of
privilege drift between surfaces.

## Decision

`lib/services/*` holds the authoritative domain operations and
authorization-aware queries. **Every** surface calls them: pages and server
actions, REST routes, GraphQL resolvers, MCP tools, automations, and the sync
engine's server endpoints. Route handlers stay thin; shared input shapes live
in `lib/validators/`; reusable pure logic (filters, search parsing, three-way
merge, workflow mapping) lives beside them in `lib/`. If a rule exists in only
one surface, that is a bug.

## Consequences

- One authorization model: role, membership, and guest project scope are
  enforced once, so a role failure on one surface is a role failure on all —
  you cannot route around it.
- Parity is structural: GraphQL and MCP gained knowledge/phases support by
  adding facades over the same services, not by re-implementing rules.
- The cost is discipline: a "quick fix" in a route file is wrong by
  definition — it belongs in a service.