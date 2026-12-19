# ADR 0019 — MCP hosts sign in with OAuth and register themselves

- **Status**: accepted
- **Date**: 2026-12

## Context

Verk's MCP server already spoke the authenticated remote MCP spec — protected-resource and
authorization-server metadata, authorization code with PKCE — but its authorization server
issued nothing to a client it had not been told about. An app had to be pre-registered by a
team admin and its client id copied into the host by hand; tokens never expired and could not be
refreshed. Connecting an agent was an admin task, where on Linear's server it is pasting a URL
and clicking Authenticate. The gap was not the protocol. It was three missing pieces: dynamic
client registration (RFC 7591), refresh, and a consent screen that knows what to grant.

## Decision

- **Clients register themselves.** `POST /api/oauth/register` implements RFC 7591, and
  `/.well-known/oauth-authorization-server` names it
  ([`lib/mcp/oauth-metadata.ts`](../../lib/mcp/oauth-metadata.ts)). Registration is open and
  rate limited; a client nobody approves is pruned after thirty days.
- **The consent screen grants a team and an access level**
  ([`app/oauth/authorize/page.tsx`](../../app/oauth/authorize/page.tsx)). A self-registered
  client belongs to no team, so the person picks one they are a member of; an app a team admin
  registered stays bound to its team. `read` is a guest-level key, `write` a member key, and the
  person may choose less than the client asked for, never more.
- **An access token is still an API key** ([`lib/services/oauth.ts`](../../lib/services/oauth.ts)),
  so every existing check applies to it unchanged. It now expires after seven days and carries a
  refresh credential that lasts thirty days and restarts on every use. A refresh rotates both in
  place, as a compare-and-set, so one credential refreshes once. Tokens issued before this
  record keep working until revoked.
- **Revocation is an endpoint and a setting**: `POST /api/oauth/revoke` (RFC 7009) for clients,
  **Account → Connected apps** for people.
- **The challenge names both scopes.** A client sends the challenge's scope back in its
  authorization request, so without `scope="read write"` a zero-config client would have been
  granted `read` and refused every write.
- **`/api/mcp/readonly`** serves the existing `readonly` toolset from its own URL, for a host
  that must never write whatever its token allows.
- **Redirect URIs follow RFC 8252 for native apps**: a loopback redirect may change its port,
  and a desktop app's private-use URI scheme is accepted. PKCE (S256) stays mandatory, which is
  what makes both safe.

## Consequences

- Connecting a host is one step: paste the server URL. The admin's OAuth apps page is now only
  for apps a team builds itself.
- Open registration means anyone who can reach the server can create client rows. The budget is
  20 per minute per address, and a registered client can do nothing until a person approves it.
- One connection is one team. A person who wants a host in several teams adds it once per team.
- A client that cannot refresh signs in again after a week; one that can stays signed in while
  it is used at least once a month.
- [`tests/unit/oauth-*.test.ts`](../../tests/unit/oauth-registration.test.ts) hold the rules:
  registration validation, scope parsing, redirect matching, code exchange, rotation and
  revocation. The setup guide is [`docs/mcp.md`](../mcp.md).
