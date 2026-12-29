# Agent quickstart

Verk runs a local Streamable HTTP MCP server for your connected workspace.
The unauthenticated server card at `/.well-known/mcp/server-card.json` reports the
protocol version, endpoints, capabilities, and registry-derived tool counts.
`/llms.txt` provides the same connection facts in plain text. The authenticated
`tools/list` response is authoritative for exact schemas and safety annotations.

## Try the workflow

On a new installation choose **Try a sample workspace**. The walkthrough uses simulated reports and local component state. Exit to discard it. Use **Plan a temporary task** to draft work in memory. Copy notes before closing or reloading. For a persistent local board, sign in and open **MCP Hub → Device tasks**. Save the temporary tasks there in the same window. The signed-in workspace key protects saved tasks and device run history. Keep a separate backup because these files stay on the device.

Choose **Start from Git** to inspect a trusted local checkout. Preview the detected tools and checks before copying the guide into requirements. Save the task, optionally choose a Codex model, then choose **Run on this device**. Temporary planning works offline. Execution requires a signed-in local Codex CLI and can send saved task material and code to your provider. Each run starts at committed HEAD in a separate worktree and has a 15-minute limit. A device task stays local until you copy it. Device runs use local approval and do not participate in workspace claims, acceptance rules or team reporting.

For agent connections, [connect a workspace](cloud.md) and create a team for each product. **MCP Hub → Device tasks** lets you explicitly copy a saved task into the selected team. The action creates an issue with its requirements, decisions and checks in the description. Repeating the same request reuses its creation receipt. Later edits are separate.

## Connect a repository

Open **MCP Hub** for the intended team. The standard URL is `http://127.0.0.1:23817/api/mcp/teams/TEAM_ID`. Replace TEAM_ID with the ID from the Hub. An API key or OAuth grant is bound to its own team. The root endpoints refuse to choose between multiple teams for an unscoped session.

On the desktop, a team administrator can choose a trusted Git root with an existing commit. Verk remembers the path for this user and team on this device. **Review guide** drafts a document from known manifests, common package directories, selected dependency names, workflow filenames and standard script names. Discovery is bounded and can miss custom layouts. Verify commands and add project boundaries before sharing it. The discovery step does not run scripts. **Install here** changes the selected editor's project settings after confirmation. **Forget** only removes the saved path.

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

## Run a local task from the desktop

1. Install Git and a recent Codex CLI supporting ephemeral JSON execution, then sign in locally. In **MCP Hub**, select a repository and refresh detection. Check that Verk can find the executable in its application environment.
2. Save the issue. Choose **Send to agent → Run with local Codex**, select the checkout, and read the native confirmation. Approve only code and source material you trust and are allowed to share. The CLI can read files and run commands. The model provider may receive repository content and the bounded brief. A worktree shares repository metadata with the original checkout.
3. Verk checks administrator access, the workspace emergency switch, configured repository allowlist, branch rules, duration and current issue context. It creates a branch under `verk/` at committed HEAD in a separate worktree. Uncommitted changes in your original checkout stay there. The local CLI uses workspace-write with built-in search and subagents disabled. Local provider billing and connectivity are separate from hosted runner controls. A local run cannot enforce a provider spending cap.
4. Follow the issue or Agents page. The native host holds the claim token, renews the lease and checks for context changes. It flags paths also changed in another retained worktree for the same user, team and repository. **Stop run** requests cancellation and keeps the worktree. An interrupted app may leave a lease until expiry. Use `git worktree list` in the original repository to locate retained work.
5. After execution, inspect the report and diff, run checks and commit the intended changes in the generated worktree. Verk waits up to 30 minutes. Use **Send to review** to share the summary, reported checks, risks, branch, available commit and token totals. Include an optional pull request link. The commit is recorded only for a clean worktree ahead of the original commit. No automatic commit, push, merge or deployment occurs. Use your normal Git workflow to integrate and remove worktrees after preserving required changes.

### Inspect and recover work

- **Inspect changes** previews one changed file at a time. Use **Refresh files** after edits. Notes refer to line numbers in the displayed patch at the time of review. They are local and do not move as the file changes. Copy notes explicitly to share them. Check the full diff in your editor, especially for large files, sensitive paths, links or truncated previews.
- **Read-only review** starts a separate Codex process with an optional model override and a five-minute maximum. This can incur another provider charge. It does not supply CI evidence or approve a submission. Verify findings against the current checkout.
- Restarting never automatically starts another provider call. **Resume worktree** starts a fresh CLI process with the current task and retained edits. For team work, reopen the issue handoff, choose the original repository and retained branch, and approve a new claim once the previous claim and any pending review are resolved. A resumed run has no private chat history.
- Encrypted local history retains reports, review notes, paths and a bounded event list. It keeps up to eight earlier attempts on resume. It excludes prompts, claim tokens, raw tool output and patches. Git files are ordinary files on disk. Workspace backups exclude the local run journal and worktrees. **Remove clean worktree** requires native confirmation and retains the branch and report. Preserve all files first, including ignored files. Deleting a device task leaves its reports in **Run history**. Use **Activity → Delete local run history** to remove a finished run and its saved attempts from this device. This ends the ability to resume it in Verk and leaves Git files intact.

## Work across sessions

1. In Documents, record product constraints. In an issue, mark important comments as decisions. Include acceptance criteria and the commands that verify them.
2. Open the issue handoff and share the brief with your coding client. An agent can retrieve it with `request_context` using kind `issue` and the internal issue ID. Check the manifest for omitted or truncated content. Increase **Brief budget** if required sources are incomplete. A larger budget can increase provider usage. Resolve conflicting or expired decisions with the owner. Read previous feedback with `list_results`.
3. Claim one task with `claim_issue`. Pass `agentName` to identify the run. You must supply the brief’s `revision` and `contextHash` as `expectedRevision` and `expectedContextHash`. Stop and refresh if a heartbeat reports changed context. Pin comments that must interrupt current work. Ordinary discussion and unrelated guidance do not invalidate a claim. Linked requirements, critical decisions and blockers can invalidate it. Keep the returned `claimToken` private to that execution. Use the same credential and token for `heartbeat_claim`, `release_claim` and `submit_result`. A separate session needs a new claim. If the token is lost, let the lease expire or have an administrator release the active claim after checking with the original agent.
4. Submit the summary and available evidence using `resultUrl`, `branch`, `commit`, `tests` and `risks`. Use an HTTPS link without credentials or query parameters. Test descriptions are statements from the agent. Check the diff and actual CI run before accepting.
5. Review in **Today**. Accept a current result or request changes with a note. After changes are requested, a fresh session can pick up the issue, read the previous review and submit another result. Acceptance updates Verk. It never merges or deploys code.

### Check the evidence

Team administrators set requirements on the Agents page. Use `get_acceptance_policy` to discover them. The default **Professional** policy requires a full commit SHA and branch verified by a recent provider sync, a passing test report and passing type checks. Include a passing count or a named successful test command. For local work without a provider, administrators can explicitly choose **Personal** with a recorded reason. It accepts self-reported passing tests. **Strict** also requires a change URL, independently verified passing CI and a documentation check. Record `testStatus`, `typecheckStatus` and `docsStatus` as `passed`, `failed`, `skipped` or `unverified`. Supply usage only when known. Missing prices remain unknown.

Provider verification checks a confirmed, accessible pull or merge request against its current branch, commit and check head. The provider connection must be healthy and its last sync within one hour. An agent's narrative alone cannot establish provider verification. Refresh the integration if the evidence has expired. Reviewers must resolve changed requirements before acceptance. Administrative exceptions to eligible checks require a reason and leave an audit record.

### Read the dashboard

**Today** groups the last 30 days of connected submissions by reported agent name. An agent name can cover several models or people. Accepted and changes-requested counts describe human decisions on submissions. The median approval time starts at submission and ends at acceptance. Released or expired claims may have no result. Only submissions that supplied a cost contribute to spend. Inspect the priced count before comparing costs across agents.

Release checks use the latest submission for each visible issue. Open a hold to review its issue, verify the provider sync and resolve outstanding feedback. A local review exception still needs attention before release. A partial assessment can omit issues outside your permissions. Verk does not publish builds from this view.

### Carry decisions between sessions

Use **Pin decision** on a comment to highlight a requirement on that issue. For project guidance, open **Session & decisions → Decisions** and propose a named decision with its rationale and affected components. An issue without a project contributes team-wide guidance. A decision remains subject to access to its source issue. An archived, deleted or moved source can make the decision unavailable. A project document or a team document created with the **Product memory** template can supply additional background.

Each submitted result contributes a session recap. Released and expired claims retain the last progress note when another claim replaces them after migration 0009. Previously overwritten claims cannot be reconstructed. Verk collects the submitted evidence and up to eight progress notes from the claim. It does not read the agent's private chat. To draft a decision automatically, include these four labelled lines once in the submission summary. Add the optional expiration line for a temporary constraint and replace the example date with the agreed date.

```text
Topic: Export deduplication
Component: CSV worker
Decision: Deduplicate retries by export ID
Rationale: Retried requests must produce a single file
Expires: 2030-01-01
```

Read `list_memory` with the issue reference to check the saved proposal. For additional decisions call `propose_decision` with `issue`, `topic`, `component`, `statement`, `rationale` and optionally `resultId` and `expiresAt`. Use ISO dates. Date-only expirations take effect at midnight UTC. The source submission must pass review before its linked decision can be confirmed.

An administrator reviews drafts in **Documents → Product memory**. Mark a decision **Critical** when every applicable issue must follow it. Changing a critical requirement can stop other agents working on those issues. Use ordinary guidance for preferences. Reuse the existing topic to flag a replacement in the same scope. Matching ignores capitalization and repeated whitespace. Review differently worded topics manually for contradictions. Confirming a replacement supersedes the prior entry. Expired constraints appear as warnings in new briefs. Treat previous session summaries as historical evidence. Check the latest accepted decisions before acting.

### Review dependent work

Use **Session & decisions → Task plans** to draft from unchecked Markdown tasks in the saved issue description, or call `propose_plan`. The following example creates a draft with two independent tasks and one dependent task.

```json
{
  "issue": "ENG-42",
  "steps": [
    { "title": "Build the endpoint", "description": "Reject invalid requests." },
    { "title": "Prepare fixtures", "description": "Cover duplicate IDs." },
    { "title": "Verify retries", "description": "Prove one file per export.", "dependsOn": [1, 2] }
  ]
}
```

Each plan contains up to 12 steps. Dependencies use one-based numbers of earlier tasks to prevent cycles. An administrator reviews the draft, then creates all subtasks and blocking relationships in a single transaction or rejects it. A changed source revision requires a new draft. Check the new issue identifiers and current blockers before claiming any task.

### Upgrade from older clients

Verify a fresh [backup](cloud.md#recovery-and-backups) before migrating an existing database. Update the client skill in MCP Hub before delegating work. Finish existing runs before upgrading. Older clients must supply both preview guards to claim work and retain the returned claim token to renew or submit. Legacy submissions with unknown issue revisions require another review cycle. A pending result needs interactive review even if an older client supplies `complete: true`. Reconnect clients that previously relied on the first team at the root URL.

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
