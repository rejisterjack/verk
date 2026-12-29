# Agent quickstart

Verk runs a local Streamable HTTP MCP server for your connected workspace.
The unauthenticated server card at `/.well-known/mcp/server-card.json` reports the
protocol version, endpoints, capabilities, and registry-derived tool counts.
`/llms.txt` provides the same connection facts in plain text. The authenticated
`tools/list` response is authoritative for exact schemas and safety annotations.

## Try the workflow

On a new installation choose **Try a sample workspace**. The walkthrough uses simulated reports and local component state. Exit to discard it. For real work [connect a workspace](cloud.md) and create a team for each product you want to keep separate.

## Connect a repository

Open **MCP Hub** for the intended team. The standard URL is `http://127.0.0.1:23817/api/mcp/teams/TEAM_ID`. Replace TEAM_ID with the ID from the Hub. An API key or OAuth grant is bound to its own team. The root endpoints refuse to choose between multiple teams for an unscoped session.

From a trusted Git root with the Verk CLI available, preview the entry and then install it.

```sh
verk setup-mcp --client codex --team TEAM_ID --repo .
verk setup-mcp --client codex --team TEAM_ID --repo . --write
```

| Client | Project configuration |
| --- | --- |
| codex | `.codex/config.toml` |
| claude-code | `.mcp.json` |
| cursor | `.cursor/mcp.json` |
| vscode | `.vscode/mcp.json` |

Restart the client and approve access for the same team. If the browser has no Verk session, use **Review in Verk** to finish in the signed-in desktop window. Check the client's name, callback, team and permissions before approval. Codex loads project settings in trusted projects. For a user-wide installation omit `--repo .`. Verk stores backups of changed repository files in its private data directory under `mcp-backups`. User-wide configurations use a sibling `.bak` file. Replace `--write` with `--rollback` to restore a prior copy. Repository setup refuses static credentials. Use client secret storage for unattended API keys.

Confirm the team with `whoami` and inspect `tools/list` before writing. Append `?tools=readonly` to the team URL for a read-only tool catalog. For access control use a restricted credential. Selecting a catalog alone does not restrict a credential on other endpoints.

## Work across sessions

1. In Documents, record product constraints. In an issue, mark important comments as decisions. Include acceptance criteria and the commands that verify them.
2. Open the issue handoff and share the brief with your coding client. An agent can retrieve it with `request_context` using kind `issue` and the internal issue ID. Check the manifest for omitted or truncated content. Read previous feedback with `list_results`.
3. Claim one task with `claim_issue`. Pass `agentName` to identify the run. Keep the returned `claimToken` private to that execution. Use the same credential and token for `heartbeat_claim`, `release_claim` and `submit_result`. A separate session needs a new claim. If the token is lost, let the lease expire or have an administrator release the active claim after checking with the original agent.
4. Submit the summary and available evidence using `resultUrl`, `branch`, `commit`, `tests` and `risks`. Use an HTTPS link without credentials or query parameters. Test descriptions are statements from the agent. Check the diff and actual CI run before accepting.
5. Review in **Today**. Accept a current result or request changes with a note. After changes are requested, a fresh session can pick up the issue, read the previous review and submit another result. Acceptance updates Verk. It never merges or deploys code.

### Upgrade from older clients

Verify a fresh [backup](cloud.md#recovery-and-backups) before migrating an existing database. Update the client skill in MCP Hub before delegating work. Finish existing runs before upgrading. Older clients without claim tokens cannot renew or submit. Legacy submissions with unknown issue revisions require another review cycle. A pending result needs interactive review even if an older client supplies `complete: true`. Reconnect clients that previously relied on the first team at the root URL.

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
