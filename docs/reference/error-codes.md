# Error codes

Every REST error is JSON: `{ error: <message>, code: <CODE>, details? }`. The
HTTP status tells a client *what kind* of problem; `code` is the stable,
machine-readable answer to branch on. MCP wraps the same codes as
`{ error: { code, message, retryable } }` with `isError: true`.

## Envelope

| Field | Meaning |
| --- | --- |
| `error` | A human-readable sentence, safe to show |
| `code` | One of the codes below (`BAD_REQUEST` when nothing more specific applies) |
| `details` | Optional structured context — for example the current issue on a revision conflict |

## Codes

| Code | Status | Meaning | What to do |
| --- | --- | --- | --- |
| `BAD_REQUEST` | 400 | Malformed input | Fix the body; the message names the field |
| `VALIDATION` | 400 | A validator rejected the shape | Same as above; `details` carries field errors |
| `UNAUTHORIZED` | 401 | Missing or invalid credentials | Send the bearer key, or sign in |
| `FORBIDDEN` | 403 | Role, guest scope, or policy says no | Use a higher-role key — or do not: the surface is closed to this principal |
| `NOT_FOUND` | 404 | Missing — or not visible to this caller (deliberately the same answer) | List again for a current id; do not probe |
| `CONFLICT` | 409 | A revision precondition failed (`If-Match`), or a true same-line merge conflict | Re-read (the current row is in `details.issue`), merge, retry |
| `STALE_REVISION` | 412 | A knowledge page save's revision precondition failed | Re-read the page and rebase on the new revision |
| `GATE_BLOCKED` | 409 | A phase transition's gates are not satisfied | `details` lists the blockers; override needs an admin and a reason |
| `REVIEW_OPEN` | 409 | A review is already pending on the page | Decide the open review first |
| `PROPOSAL_REQUIRED` | 403 | A service account attempted a direct knowledge write | Service accounts change knowledge through proposals |
| `CONTEXT_BUDGET_EXCEEDED` | 422 | A context pack cannot fit its token budget | `details` names the oversized items — nothing was silently dropped |
| `RATE_LIMITED` | 429 | A request budget is exhausted | Wait for `Retry-After`; see [rate-limits.md](rate-limits.md) |
| `CREDENTIAL_ENCRYPTION_UNAVAILABLE` | 503 | The credential vault has no `CREDENTIAL_ENCRYPTION_KEY` | Set the key; see [the rotation runbook](../runbooks/secret-rotation.md) |
| `CREDENTIAL_ENCRYPTION_INVALID` | 503 | The configured key is not 32 bytes | Generate with `openssl rand -base64 32` |

## Rules of the road

- **404 is authorization-shaped on purpose**: a caller learns nothing about
  resources they may not see.
- **Conflicts carry the current row**, so a client never has to guess what it
  raced with.
- Codes are stable; messages are not — branch on `code`, log `error`.
