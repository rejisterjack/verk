# ADR 0004 — Services record domain events; handlers consume them

- **Status**: accepted
- **Date**: 2026-11

## Context

A single issue change fans out into webhook deliveries, subscriber
notifications, Slack posts, search-index updates, and automation rules. When
services called each consumer directly, the coupling meant: one failing
consumer could fail the user's write, ordering was implicit, and adding a
consumer meant editing every service.

## Decision

Services **record** a `DomainEvent` — inside the mutation's transaction when
there is one — and dispatch it (`lib/services/domain-events.ts`). They never
call `dispatchWebhooks`, `notifyIssueSubscribers`, `notifyTeamSlack`, or
`runAutomations` directly. Consumers live in `lib/services/event-handlers.ts`
and the per-domain modules (`issue-event-handlers.ts`,
`knowledge-event-handlers.ts`, `search-event-handlers.ts`), in the order the
services used to call them. Rules that hold the design together:

- Handlers are isolated: one failing handler logs `event.handler.failed` with
  its `eventId`; the rest still run.
- Paths that were never transactional emit with `bestEffort: true` — a failed
  event write is logged and handlers still run on an `unrecorded-*` event, so
  side effects are never lost.
- **Automations run last and stay synchronous**: `createIssue`/`updateIssue`
  return the row as automations left it.

## Consequences

- The user's write succeeds or fails on its own merits; fan-out failures are
  logged and visible in diagnostics, never surfaced as a failed edit.
- New consumers are new handlers, not edits across the services.
- Moving automations into a background job would change what
  `createIssue`/`updateIssue` return — anyone proposing that must change those
  callers in the same move.
- Events double as a 90-day audit/debug trail (`EventHandlerRun` records
  per-handler outcomes).
