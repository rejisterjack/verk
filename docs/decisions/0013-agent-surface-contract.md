# ADR 0013 — The agent surface is a contract, held by a test

- **Status**: accepted
- **Date**: 2026-12

## Context

The MCP surface grew to 73 tools. Agents (not people) read its descriptions, plan from
its schemas and branch on its errors, and three things had drifted: only three tools
declared what they return, a tool that returned a list answered with text alone (the
protocol allows only an object in `structuredContent`), and a failure told the agent
what went wrong but not what to do next. Nothing failed when a new tool skipped any of
this.

## Decision

Every tool meets one contract, applied in one place
([`lib/mcp/verk-tool.ts`](../../lib/mcp/verk-tool.ts)) and held by
[`tests/unit/mcp-quality-gate.test.ts`](../../tests/unit/mcp-quality-gate.test.ts):

- **A title, annotations and an `outputSchema`.** Specific shapes live in
  [`lib/mcp/output-schemas.ts`](../../lib/mcp/output-schemas.ts); a tool without one gets
  an open object, which still promises that `structuredContent` is an object. Schemas are
  _loose_ (no `additionalProperties: false`) and mark a field required only when the tool
  always sets it, so a new column never turns a good call into a failed one.
- **Always an object.** A bare list is wrapped as `{ items }`, in the text and in
  `structuredContent` alike.
- **Errors carry guidance.** `error` keeps `code`, `message` and `retryable`, the only
  fields a client may branch on, and may add `hint` and `suggestedTool`
  (`errorGuidance`). Guidance is advice and tests do not pin its wording.
- **Cheaper reads.** `list_issues` and `get_issue` take `fields`; `id` and `number`
  always come back. `request_context` also returns a `resource_link` to the immutable
  pack, so a host can keep the link instead of the text.
- **Discoverable before connecting.** [`/.well-known/mcp/server-card.json`](../../lib/mcp/server-card.ts)
  lists the connection facts, toolset sizes (counted from the registry) and one line per
  tool, with no credential. Prompt arguments and the issue and knowledge-page resource
  templates complete with the caller's real ids
  ([`lib/mcp/completions.ts`](../../lib/mcp/completions.ts)), in both protocol eras, and
  only through lookups that apply the caller's own access.

A service account is also held to its own workspace: an empty team allow-list means "any
team of this workspace", never "any workspace's team"
([`lib/mcp/http.ts`](../../lib/mcp/http.ts)).

Nothing was renamed, and no required argument was added.

## Consequences

- `tools/list` grew by about 26,000 characters (roughly 6,600 tokens) for the output
  schemas: 95,215 characters in all. That is the price of letting a host plan around each
  answer; the gate caps the schemas at a third of the list, and `?tools=core` or
  `?tools=readonly` remains the answer for a small context budget.
- Every tool names a specific shape, and the gate fails on one left on the open
  fallback, or on a schema kept for a tool that no longer exists. A new tool therefore
  cannot ship without saying what it returns.
- `fields` selects top-level keys only. Nested selection would need a query language the
  surface does not otherwise have.
