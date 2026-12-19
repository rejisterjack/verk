# ADR 0020 — A Linear-shaped GraphQL schema lives beside Verk's

- **Status**: accepted
- **Date**: 2026-12

## Context

Linear's clients speak Linear's schema: `viewer` and `organization` at the root, `teams` and
`workflowStates`, Relay connections with `nodes`, `edges` and `pageInfo`, an integer `priority`
and a float `estimate`, and `issueCreate` / `commentCreate` mutations that answer
`{ success, lastSyncId, issue }`. Verk's schema ([`lib/graphql/schema.ts`](../../lib/graphql/schema.ts))
is its own: the stored enums, plain-array lists, `nextCursor` paging. The first parity slice
added Linear's names for `Issue.state`, `team`, `parent`, `children` and a Relay-shaped
`IssuePage`, but the Linear SDK's field fragments still fail validation on the missing fields, and
the endpoint's limits (depth 8, 400 fields) are below what those fragments need. Grafting several
hundred Linear types onto the Verk schema would break the clients that already use it.

## Decision

- **Two schemas, two endpoints.** A second package, `lib/graphql/linear/`, holds a pinned subset of
  Linear's published SDL (its licence checked before it is copied) with resolvers per type, a
  connection helper, a filter compiler onto the existing filter tree (`lib/issue-filter.ts`), an
  error formatter in Linear's shape, and correct nulls or empty connections for anything Verk does
  not have, so a query that validates on Linear validates here.
- **`POST /api/graphql` serves it by default.** The Linear SDK reaches it with
  `baseUrl: "https://<host>/api"`. A request that sends `x-verk-schema: verk` gets Verk's schema on
  the same URL, and `/api/teams/{id}/graphql` keeps Verk's schema unchanged
  ([`app/api/graphql/route.ts`](../../app/api/graphql/route.ts)).
- **Every resolver calls the services layer** (ADR 0008), so permissions, domain events and the
  offline invariants are the same whatever schema a client used.
- **Limits match the traffic:** a higher depth and field budget plus a complexity budget on this
  endpoint; introspection is on; Linear-compatible `Complexity-*` headers are returned.
- **It ships under a kill switch** (ADR 0011): `VERK_LINEAR_GRAPHQL=0` makes `/api/graphql` answer
  Verk's schema again.
- The tier-1 contract (queries, mutations, conventions) is listed in
  [linear-replacement-plan.md](../linear-replacement-plan.md) and held by contract tests that run
  the pinned `@linear/sdk` against this server.

## Consequences

- Two schemas to maintain. The contract suite and a quarterly re-diff against Linear's schema are
  the price of compatibility.
- `Issue.priority` and `Issue.estimate` keep their stored types in Verk's schema; only the
  Linear-shaped schema presents the integers, as [ADR 0018](0018-workflow-state-at-the-boundary.md)
  does at the REST boundary.
- Clients that cannot be satisfied by the subset keep working against Linear until the subset grows;
  nothing in Verk depends on them.
