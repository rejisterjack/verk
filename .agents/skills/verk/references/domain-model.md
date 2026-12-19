# Verk domain model

Read only the sections relevant to the workspace task.

## Core hierarchy

- A **team** is the authorization and data boundary. An MCP key is bound to one team.
- An **issue** has a team-local number plus a globally unique ID. Mutating MCP tools generally require the ID.
- Issues may belong to a **project**, **cycle**, **release**, and one **parent issue**; they may have labels, an assignee, comments, relations, customer requests, and attachments.
- A **project** can carry dates and status, belong to initiatives, depend on other projects, and contain milestones/issues.
- An **initiative** may nest under another initiative and roll up projects, health, target date, documents, and key results.
- A **release** belongs to a pipeline and stage; issues can be assigned to it.
- A **document** can attach to a project or initiative and uses line-aware optimistic merging.
- A **customer request** records demand and may link to an issue. Customer tier and annual recurring revenue are user-entered planning values, not billing data.
- A **saved view** stores layout and an issue filter that can be passed to `list_issues`.

## Issue state

Each issue has two related state concepts:

- `status`: a coarse category—`BACKLOG`, `TODO`, `IN_PROGRESS`, `DONE`, or `CANCELLED`.
- `workflowStatusId`: the team's actual workflow column. Its type maps back to the coarse category.

Always prefer the workflow status for column identity. Custom states such as “In review” cannot be represented faithfully by coarse status alone. Fetch `list_statuses` before placing an issue into a named column.

Priority is `NONE`, `LOW`, `MEDIUM`, `HIGH`, or `URGENT`. Estimate values are team-configurable strings, so reuse values already accepted by that team instead of assuming a numeric scale.

Archived issues are excluded from normal views and stay archived until somebody deletes them. `list_issues` with `archived: true` reads the archive. A deleted issue is gone from the team, but an admin or whoever deleted it can restore it as it was for 30 days.

## Relations and sub-issues

An issue can have one parent and sub-issues up to eight levels deep. Team settings may copy the parent's project, cycle, and labels to a new sub-issue and may finish a parent when its last child finishes.

Issue relations include blocking, related, parent/child, duplicate, and duplicated-by forms. Verk rejects self-relations and cycles. Marking an issue as a duplicate is not merely a link: the duplicate is cancelled and its watchers are moved to the canonical issue.

## Filters and search

Structured filters are shared by saved views, REST, UI, and MCP. A group has `op: "and" | "or"` and `rules`; a rule has `field`, `op`, and `value`. Supported concepts include status, workflow status, priority, estimate, people, project, cycle, milestone, parent, labels, text, number, dates, blockers, and sub-issues. Use the live `list_issues` schema for exact operators and values.

Global search spans issues and their comments plus projects, initiatives, documents, customers, cycles, and people. It is better for discovery; structured filters are better for exact backlog slices.

## Authorization and concurrency

Owners, admins, members, and project-scoped guests use the same service-level authorization across UI, REST, GraphQL, and MCP. Never infer that a second surface grants broader access.

The web/PWA issue workflow uses revision checks and an IndexedDB outbox. MCP writes go directly through the same domain services and validation but are not offline-queued. Documents use `baseBody` for a three-way line merge. Agent claims use leases and compare-and-set ownership.

## External surfaces

Verk also exposes REST, GraphQL, webhooks, OAuth, SCIM, Slack/GitHub/GitLab integrations, inbound intake, and a smaller issue-only prompt agent. Prefer MCP for general agent operation because it exposes the broadest typed tool surface. Use another surface only when the task specifically requires functionality MCP does not provide.
