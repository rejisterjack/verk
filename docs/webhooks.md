# Webhooks

Outbound webhooks notify your integration when work changes. Hooks are
configured per team under **Settings → Webhooks** (admins), through the
Zapier-style REST surface below, or with the admin MCP tools (`create_webhook`,
`set_webhook_enabled`, `delete_webhook`, `list_webhook_deliveries`,
`retry_webhook_delivery`). The signing secret is shown **once**, at creation —
store it then.

## Event catalog

New hooks subscribe to the **default set** automatically; the knowledge, phase,
and agent families are opt-in, so an existing automation's expectations never
change shape underneath it.

**Default set (10) — the issue-centric events:**

| Event | Fired when |
| --- | --- |
| `issue.created` / `issue.updated` | an issue is created or changed |
| `issue.deleted` | an issue is deleted for good |
| `issue.archived` / `issue.restored` | an issue is archived or restored |
| `comment.created` | a comment is posted |
| `attachment.created` / `attachment.deleted` | a file is attached or removed |
| `project.updated` | a project changes |
| `cycle.advanced` | a cycle rolls over |

**Knowledge workspace (15, opt-in):** `knowledge.page.created`,
`knowledge.page.archived`, `knowledge.page.deprecated`,
`knowledge.page.restored`, `knowledge.review.requested`,
`knowledge.review.approved`, `knowledge.review.rejected`,
`knowledge.review.overdue`, `knowledge.save.conflict`,
`knowledge.share.created`, `knowledge.share.revoked`,
`knowledge.share.denied`, `knowledge.asset.created`,
`knowledge.asset.deleted`, `knowledge.export.ready`. Knowledge payloads carry
**ids and metadata only — never page bodies, passcodes, or storage URLs**.

**Project phases (8, opt-in):** `phase.created`, `phase.updated`,
`phase.deleted`, `phase.transitioned`, `phase.requirement.added`,
`phase.requirement.removed`, `phase.approval.recorded`,
`phase.gate.blocked`.

**Agent control plane (1, opt-in):** `agent.claim.compensated`.

## Payload shape

Every delivery is a JSON POST of `{ event, payload, teamId }`:

```json
{
  "event": "issue.updated",
  "payload": {
    "id": "ckexample0000000000000000",
    "number": 42,
    "title": "Example issue",
    "description": "This is a sample payload.",
    "status": "TODO",
    "priority": "HIGH",
    "assigneeId": null
  },
  "teamId": "team_example"
}
```

`comment.*` payloads carry `{ issueId, body }` and `attachment.*` carry
`{ issueId, name }`. A believable sample for every event is one call away:
`GET /api/teams/{teamId}/hooks` (admin key) returns `{ events, samples }`, so a
trigger can be tested before any real event fires.

### Linear-compatible format

A hook can ask for Linear's envelope instead: choose **Linear-compatible** as
the payload format when adding it, or send `"format": "linear"` when creating
it over REST. The default is `verk`, the shape above, and it never changes
underneath an existing hook.

```json
{
  "action": "update",
  "type": "Issue",
  "data": { "id": "…", "identifier": "ENG-42", "priority": 2, "priorityLabel": "High",
            "estimate": 5, "state": { "type": "started" }, "status": "IN_PROGRESS" },
  "url": "https://your-verk/acme/issue/ENG-42",
  "createdAt": "2026-12-17T10:00:00.000Z",
  "organizationId": "…",
  "webhookTimestamp": 1797500000000,
  "webhookId": "…"
}
```

`action` is `create`, `update` or `remove`; `type` is `Issue`, `Comment`,
`Attachment`, `Project` or `Cycle`. An issue's `data` keeps its stored fields
(`status`, and the original priority name as `verkPriority`) next to Linear's.
Knowledge, phase and agent events have no Linear equivalent, so they are sent
in the Verk body even to a Linear-compatible hook.

On an `issue.updated`, the envelope also carries `updatedFrom`: the previous
value of each field the update really changed (`{ "priority": "NONE" }` after a
change to High). A write that sets a field to the value it already had adds
nothing, and an update that changes nothing has no `updatedFrom` at all. It
holds Verk's stored values, so the old priority is the name (`NONE`), not the
integer. Updates that come through other paths (a parent change, labels) send
no `updatedFrom`.

A Linear-compatible hook also gets Linear's headers next to the `X-Verk-*` set:
`Linear-Delivery` (the delivery id), `Linear-Event` (the envelope's `type`, such
as `Issue`) and `Linear-Signature`, the **bare hex** HMAC-SHA256 of the raw body
(no `sha256=` prefix, unlike `X-Verk-Signature`). A receiver written for Linear
verifies it with the hook's secret and needs no change.

## Verifying a delivery

Verk signs the exact raw request body with the hook's secret (HMAC-SHA256).
Every delivery carries:

- `X-Verk-Event` — the event name (also present in the body).
- `X-Verk-Delivery` — the delivery id; stable across retries of the same
  delivery, so a receiver can deduplicate.
- `X-Verk-Signature` — `sha256=<hex digest>` of the raw body.

Recompute the HMAC over the **raw bytes** (before any JSON re-parsing) and
compare in constant time:

```ts
import { createHmac, timingSafeEqual } from "node:crypto";

function verify(rawBody: string, signatureHeader: string, secret: string) {
  const expected =
    "sha256=" + createHmac("sha256", secret).update(rawBody).digest("hex");

  const a = Buffer.from(expected);
  const b = Buffer.from(signatureHeader);

  return a.length === b.length && timingSafeEqual(a, b);
}
```

A missing or mismatched signature means the request did not come from Verk —
drop it.

## Delivery behavior, retries, timeouts

- The first attempt is made synchronously with the triggering write; failures
  never fail that write.
- Timeout is **10 seconds** per attempt, and redirects are **not followed**
  (`redirect: "manual"`) — a redirect could send the payload somewhere the URL
  check never saw.
- Failed deliveries retry with backoff: **1 minute, 5 minutes, 30 minutes,
  2 hours** (5 attempts total), then the delivery is marked `failed`.
- Retried: network errors, timeouts, `5xx`, `408`, `429`. Not retried: other
  `4xx` — the receiver is saying the request itself is wrong.
- Every attempt is recorded: **Settings → Webhooks → delivery log** shows the
  status, response code, and error per delivery, with a manual **retry** button
  for failed or pending ones (admins; also `retry_webhook_delivery` over MCP).
- Retention: delivery rows are kept **14 days**.
- Retry latency depends on the cron topology: overdue retries drain right after
  the next write (the proxy runs the queue for a few seconds after any request
  that may have queued work), inside any later event for the same team
  (opportunistic), once a day from the daily cycles cron as the backstop, and
  whenever `/api/cron/jobs` runs — schedule that route for a timed drain as well
  (see [deployment.md](deployment.md#cron-topology)).

## Destination rules (SSRF guard)

Hook URLs must be **public `https` addresses**. Refused at creation and again
at delivery time: non-http(s) schemes, URLs with embedded credentials,
`http://`, `localhost` and `*.localhost`, private/link-local IPv4 and IPv6
literals, carrier-grade NAT ranges, integer or hex IP forms, and
`.internal`/`.local` names. Hostnames that merely *resolve* to a private
address are not caught by this cheap always-on check. `WEBHOOK_ALLOW_PRIVATE=1`
turns the guard off **for local development only**.

A disabled hook — or one whose address is no longer allowed — is not retried;
its pending deliveries are marked failed.

## Zapier-style REST hooks

For automation tools that prefer a per-event subscribe/unsubscribe API
(Zapier, Make, n8n), `POST /api/teams/{teamId}/hooks` is a thin surface over
ordinary webhooks. It needs an **admin API key or session**.

- `POST { "targetUrl": "https://…", "event": "issue.created" }` — subscribes
  and answers `201 { id, secret }`. The secret is shown once.
- `GET` — the event list and one sample payload per event.
- `DELETE ?id=…` — unsubscribes.

## Management surfaces

| Surface | What it can do |
| --- | --- |
| Settings → Webhooks | create (secret shown once), disable/enable, delete, delivery log, manual retry |
| REST (`/api/teams/{teamId}/webhooks`, `/hooks`) | same operations with an admin key |
| MCP admin tools | `list_webhooks`, `create_webhook`, `set_webhook_enabled`, `delete_webhook`, `list_webhook_deliveries`, `retry_webhook_delivery` |

Creating, toggling, and deleting hooks is written to the audit log (host and
event names only — never the secret).
