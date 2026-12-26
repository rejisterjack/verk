# Agent quickstart

Verk exposes its current local-first automation surface over Streamable HTTP MCP.
The unauthenticated server card at `/.well-known/mcp/server-card.json` reports the
protocol version, endpoints, capabilities, and registry-derived tool counts.
`/llms.txt` provides the same connection facts in plain text. The authenticated
`tools/list` response is authoritative for exact schemas and safety annotations.

## Connect

| Setting | Value |
| --- | --- |
| URL | `http://127.0.0.1:23817/api/mcp` |
| Transport | Streamable HTTP |
| Protocol | `2025-06-18` |
| Authentication | Session, OAuth token, or `Authorization: Bearer verk_...` |

An API key is scoped to one team. A session or OAuth identity without a fixed
team uses its first accessible team at `/api/mcp`; use
`/api/mcp/teams/{teamId}` when the team must be explicit.

```json
{
  "mcpServers": {
    "verk": {
      "type": "http",
      "url": "http://127.0.0.1:23817/api/mcp",
      "headers": { "Authorization": "Bearer verk_..." }
    }
  }
}
```

The read-only endpoint is `/api/mcp/readonly`. It exposes only tools annotated
with `readOnlyHint: true` and refuses write-tool calls even if a client bypasses
discovery.

## Toolsets

The default endpoint returns the complete current registry. A smaller surface
can be selected with one query value:

| Query | Purpose |
| --- | --- |
| `?tools=core` | Common issue discovery, search, creation, updates, comments, and archive |
| `?tools=linear` | The current Linear-compatibility aliases plus related reads |
| `?tools=readonly` | Every tool that does not mutate state |

Toolset membership is enforced for both `tools/list` and `tools/call`. Unknown
toolset names return JSON-RPC `-32602`; they never fall back to the full surface.
The exact current counts come from the same registry used by the server and are
published by the server card and `/llms.txt`.

Every listed tool includes:

- An exact object `inputSchema` with unknown properties rejected.
- An object `outputSchema` for `structuredContent`.
- A human-readable annotation title.
- `readOnlyHint`, `destructiveHint`, `idempotentHint`, and `openWorldHint`.

Required inputs and primitive input types are checked before tool execution.
Write authorization remains role-scoped in the service layer. The read-only
endpoint adds a second enforcement layer.

## First calls

1. Call `get_team` to learn the authenticated team and its identifiers.
2. Call `list_statuses`, `list_labels`, and `list_members` instead of guessing ids.
3. Call `find_similar_issues` before `create_issue` when filing work.
4. Resolve an issue with `get_issue`; it accepts an id, number, or key such as `ENG-42`.
5. Pass an `idempotencyKey` to tools whose input schema exposes it when retries are possible.
6. Use the returned issue `revision` with `update_issue` when conflict detection matters.

Tool results contain JSON text in `content` and the same value in
`structuredContent`. Tool execution failures use `isError: true`. Protocol and
parameter failures use normal JSON-RPC error objects.

## Resources

`resources/list` returns the authenticated team resource:

```text
verk://team/{teamSlug}
```

`resources/templates/list` returns the scoped issue template:

```text
verk://issue/{issue}
```

Here `{issue}` is an issue id, number, or key. `resources/read` returns JSON only
after the same team and guest-scope checks used by tools. Unknown, malformed, or
inaccessible URIs are rejected.

## Prompts

`prompts/list` is filtered to prompts whose required tools are available in the
selected toolset. `prompts/get` returns deterministic user messages and rejects
unknown arguments.

| Prompt | Optional argument | Behavior |
| --- | --- | --- |
| `triage_inbox` | `focus` | Reviews triage and proposes priorities without mutation |
| `work_next_issue` | `priority` | Selects, claims, and outlines the next Todo issue |

The read-only surface offers `triage_inbox` but not `work_next_issue` because the
latter requires `claim_issue`.

## Discovery example

```sh
curl http://127.0.0.1:23817/.well-known/mcp/server-card.json
curl http://127.0.0.1:23817/llms.txt
```

The repository freezes the exact current registry in
`crates/server/tests/snapshots/mcp_contract.json`. Contract changes must update
that snapshot and the focused MCP tests deliberately.
