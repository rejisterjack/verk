# Sentry

Turn a new Sentry error into a triage issue. The route returns 404 until a secret is available from `SENTRY_WEBHOOK_SECRET` or a stored Sentry integration credential.

## Setup

1. Create an **internal integration** in Sentry.
2. Configure an authorized delivery process to forward the original body, signature and resource header to `POST /api/teams/{teamId}/sentry` on the local service. A remote provider cannot reach a loopback address directly. Keep the desktop API private.
3. Subscribe it to **Issue** (and, if you want alert-rule events, **Event alerts**).
4. Set `SENTRY_WEBHOOK_SECRET` to the integration's client secret.

## What is trusted

Requests are trusted only if `Sentry-Hook-Signature` is the HMAC-SHA256 of the raw body.

## What is handled

- Only `issue` with action `created` and `event_alert` with action `triggered` create issues. Assigned, resolved, comment and metric alerts return 200 without creating an issue.
- `fatal` → Urgent, `error` → High, `warning` → Medium, anything else Low. The Sentry link is attached to the issue.
- Use a stable issue ID in `data.issue.id` or an issue or group ID on `data.event`. Each Sentry issue creates one Verk issue per team. The initial delivery returns 201 and a retry returns 200 with the existing issue ID. An event ID by itself cannot identify a group.

## Rotating the secret

The client secret is compared directly — change it in Sentry and in the deployment together; see [runbooks/secret-rotation.md](../runbooks/secret-rotation.md).
