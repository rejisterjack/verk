# ADR 0012 — One MCP endpoint serves two protocol eras

- **Status**: accepted
- **Date**: 2026-12

## Context

MCP revision 2026-07-28 drops the `initialize` handshake: every request carries its
protocol version and the client's capabilities in `_meta`, and every result says
`resultType`. Clients built on earlier revisions (2025-11-25 and before) still open with
`initialize`. The official SDK (1.32.2, the latest published) implements only the
earlier revisions. Running two endpoints would split every client's configuration, the
rate limits and the documentation.

## Decision

[`lib/mcp/http.ts`](../../lib/mcp/http.ts) serves both eras from `/api/mcp` and
`/api/mcp/teams/{teamId}`, and picks one per request
([`isModernMessage`](../../lib/mcp/modern.ts)): a request that names the modern version
in `_meta` or in its headers, or mirrors a method header, is modern; `initialize` and
everything else is legacy.

- **Legacy** requests go to the SDK's Streamable HTTP transport.
- **Modern** requests are answered by [`lib/mcp/modern.ts`](../../lib/mcp/modern.ts),
  from the **same registered tools, resources and prompts**, recorded in
  [`lib/mcp/registry.ts`](../../lib/mcp/registry.ts). There is one definition of every
  tool; the era only changes the envelope.
- Protocol constants live in [`lib/mcp/protocol.ts`](../../lib/mcp/protocol.ts), which
  imports nothing, so discovery routes can use them without loading the SDK.
- Authentication, origin checks, rate limits and toolsets are decided before the era is,
  so they cannot differ between the two.

## Consequences

- A new tool, resource or prompt needs no era-specific work. A new **protocol method**
  does: it is added to the SDK path by the SDK and to `modern.ts` by us (completions
  were, in the change that followed this record).
- When the SDK implements 2026-07-28, `modern.ts` can shrink to a thin adapter or go;
  `tests/unit/mcp-modern.test.ts` pins the behaviour either way.
- Modern requests are stateless, so the server offers no long-lived streams: listing
  again replaces subscriptions.
