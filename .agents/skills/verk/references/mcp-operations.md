# Verk MCP operations

Use this reference when connecting an agent to Verk or operating a workspace through MCP. The live server's `tools/list` response is the source of truth for names and schemas.

## Install the skill

Codex and Cursor discover the skill automatically when working in the Verk repository because it is checked in at `.agents/skills/verk`. To make it available from every repository, copy the complete folder—including `references/` and `agents/`—to `~/.agents/skills/verk`.

Codex users can also ask `$skill-installer` to install the `verk` skill from the Verk GitHub repository. Restart the agent or open a new session if a newly installed skill does not appear.

Installing the skill does not connect a Verk workspace. Configure the MCP server separately for each deployment and team.

## Connect

Verk exposes a stateless Streamable HTTP endpoint at:

```text
https://<your-verk-host>/api/mcp
```

Give an interactive host the URL alone. Cline, Claude Code, Cursor, VS Code, Codex and Windsurf register themselves (OAuth 2.1 with dynamic client registration), open Verk for the person to sign in, and the person chooses the team and read-only or read-write access. Per-host steps: `docs/mcp.md`.

```json
{
  "mcpServers": {
    "verk": {
      "url": "https://<your-verk-host>/api/mcp"
    }
  }
}
```

For an unattended agent, create a team-scoped key in **Settings → API keys** and send it as:

```text
Authorization: Bearer verk_...
```

A host that must never write uses `https://<your-verk-host>/api/mcp/readonly`.

Use the client's secret or environment-variable facility instead of committing the key. Verk also publishes deployment-specific discovery at `/.well-known/verk-agent.json`.

For Codex CLI, keep the key in an environment variable and register the deployment:

```sh
export VERK_API_KEY="verk_..."
codex mcp add verk \
  --url "https://<your-verk-host>/api/mcp" \
  --bearer-token-env-var VERK_API_KEY
```

For Cursor, place the JSON configuration in `.cursor/mcp.json` for one project or `~/.cursor/mcp.json` for all local projects. Do not commit a file containing a real key.

In this repository, a configured server can be checked with:

```sh
VERK_BASE_URL=https://<your-verk-host> VERK_API_KEY=verk_... bun run mcp:smoke
```

The endpoint has two request budgets: 240 requests per minute per key and 600 per client IP by default (tunable with `MCP_RATE_LIMIT_PER_KEY` / `MCP_RATE_LIMIT_PER_IP`). Over either budget is HTTP 429 with a `Retry-After` header. A `401` means the bearer header/key is missing or invalid. Do not retry mutations blindly after an ambiguous transport failure—read the target first because the write may have succeeded.

## Roles and scope

- Every key belongs to exactly one team and acts as its creator.
- Its effective role is the lesser of the key's role and the creator's current team role. Demotion or removal takes effect immediately.
- `GUEST` is read-only and is further limited to the projects visible to that guest.
- Ordinary writes need `MEMBER`; `create_status`, `list_automations`, and `list_audit_log` need `ADMIN`.
- Detailed planning reads such as releases, documents, customers, saved views, and project dependencies require `MEMBER`, even though they do not mutate data.

Do not try another surface to bypass a role failure; REST, GraphQL, UI, and MCP share the same authorization model.

## Tool routing

Use `tools/list` before relying on this grouping. The current server has 80 tools and ten resources.

- Personal member credentials support `list_notifications`, `update_notifications`, `get_issue_schedule`, `update_issue_schedule` and `list_issue_state_history` within one team.

- **Orient in one call:** `get_team` returns the workflow statuses, labels, members, projects and cycles together. A host with a small tool budget can take one part of the surface with `?tools=` on the URL: `issues`, `agent`, `planning`, `knowledge` or `admin`.
- **Find and read work:** `search`, `list_issues`, `get_issue`, `list_comments`, `list_sub_issues`, `find_similar_issues`, plus resources `verk://backlog` and `verk://cycles`.
- **Knowledge and phases:** `search_knowledge`, `get_knowledge_page`, `list_phases`, `evaluate_phase`, plus resources `verk://workspace/{workspaceId}/knowledge`, `verk://knowledge/{pageId}`, `verk://phase/{phaseId}`, `verk://issue/{issueId}`.
- **Agent context plane:** `request_context`, `context_delta`, `pin_context`, `manage_review`, `propose_change`, `proposal_status`, plus read-only resources `verk://context/{snapshotId}`, `verk://project/{projectId}/context`, `verk://phase/{phaseId}/context`, `verk://issue/{issueId}/context` (latest existing snapshot — request_context builds new packs).
- **Create and change issues:** `create_issue`, `bulk_create_issues`, `update_issue`, `archive_issue`, `restore_issue`, `bulk_update_issues`, `add_comment`, `delete_comment`, `add_relation`, `create_sub_issue`, `set_parent_issue`.
- **A way back from a batch:** `begin_run`, `end_run`, `undo_run` — while a run is open each issue write is recorded with how to put it back; `undo_run` reverses the latest run newest-first and skips anything a person changed since.
- **Resolve planning IDs:** `list_cycles`, `list_members`, `list_projects`, `list_project_statuses`, `list_labels`, `list_statuses`, `list_initiatives`, `list_releases`, `list_documents`, `list_customers`, `list_views`.
- **Change planning data:** `create_project`, `update_project`, `create_status`, `create_initiative`, `update_initiative`, `create_release`, `set_issue_release`, `save_document`, `add_customer_request`, `set_customer_value`.
- **Dependencies:** `list_project_dependencies`, `add_project_dependency`, `remove_project_dependency`.
- **Admin operations (an `ADMIN` key):** `list_automations`, `create_automation`, `set_automation_enabled`, `delete_automation`; `list_webhooks`, `create_webhook`, `set_webhook_enabled`, `delete_webhook`, `list_webhook_deliveries`, `retry_webhook_delivery`; `list_jobs`, `get_diagnostics`, `list_audit_log`.
- **AI assistance:** `summarize_issue` is read-only; `suggest_triage` only suggests and never applies a change.
- **Coding-agent leases:** `claim_issue`, `agent_heartbeat`, `report_result`, `release_issue`.

## Safe issue workflows

### Find or inspect

Use `search` for natural terms, issue keys/numbers, phrases, exclusions, or cross-entity discovery. Use `list_issues` for structured backlog filtering. Use `get_issue` when an exact number or ID is known. Search supports quoted phrases, `-word`, issue keys, and operators such as `assignee:me`, `status:todo`, `priority:high`, `label:bug`, `project:`, `cycle:current`, and `type:doc`.

### Create

1. Call `find_similar_issues` with the proposed title.
2. If a likely duplicate exists, surface it instead of creating another record unless the user clearly wants a separate issue.
3. Resolve optional project, cycle, label, parent, and workflow-status IDs with list/read tools.
4. Call `create_issue`, then retain the returned ID and number.

`status` uses the coarse values `BACKLOG`, `TODO`, `IN_PROGRESS`, `DONE`, and `CANCELLED`. A custom column requires a `workflowStatusId` returned by `list_statuses`; it takes precedence over `status`.

### Update or bulk update

Resolve the issue to its ID, read its current state, and send only the requested fields. Passing `null` clears supported optional relationships; omitting a field leaves it unchanged. `labelIds` on `update_issue` is the complete desired label set. The bulk tool accepts at most 200 issue IDs and may return mixed success/failure, which must be reported.

Archiving hides an issue and keeps it in the archive until somebody deletes it. Deleting takes the issue out of the team; an admin or whoever deleted it can restore it as it was for 30 days. Treat bulk `delete`, `delete_comment`, duplicate relations, and parent/dependency changes as destructive or structurally significant.

### Relationships

For `DUPLICATE`, `issueId` is the duplicate and `toIssueId` is the canonical issue; Verk cancels the duplicate and moves its watchers. Blocking, parent, dependency, and initiative loops are rejected. Never reverse dependency semantics: `projectId` depends on `dependsOnId`, so the latter should finish first.

## Documents and concurrent edits

When updating a document:

1. Read it with `list_documents` and retain the body as read.
2. Edit that body locally.
3. Call `save_document` with `id`, the new `body`, and the original body as `baseBody`.

This allows Verk to merge non-overlapping line edits and reject overlapping changes instead of silently overwriting another writer.

## Coding-agent claim lifecycle

Use this flow only when an agent is actually taking responsibility for implementation work:

1. Read the issue and blockers, then call `claim_issue`. The agent becomes assignee and the issue moves to In progress. A user can hold at most five claims.
2. Call `agent_heartbeat` before the lease expires, with a short useful note when appropriate. Leases default to 30 minutes and may be extended up to four hours.
3. Call `report_result` exactly once with `completed` or `failed`. Include a concise note and an available result URL. Set `markDone` only when the requested work is genuinely complete.
4. Call `release_issue` when stopping without a result. It returns the issue to Todo and unassigns it.

Do not replace this lifecycle with `update_issue`; claims use compare-and-set semantics so two agents cannot own the same issue.
