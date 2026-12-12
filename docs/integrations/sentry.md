# Sentry

Turn a new Sentry error into a triage issue. The route stays off (404) until `SENTRY_WEBHOOK_SECRET` is set.

## Setup

1. Create an **internal integration** in Sentry.
2. Set its webhook URL to `{AUTH_URL}/api/teams/{teamId}/sentry`.
3. Subscribe it to **Issue** (and, if you want alert-rule events, **Event alerts**).
4. Set `SENTRY_WEBHOOK_SECRET` to the integration's client secret.

## What is trusted

Requests are trusted only if `Sentry-Hook-Signature` is the HMAC-SHA256 of the raw body.

## What is handled

- Only `issue` → `created` and `event_alert` are handled; assigned, resolved, comments and metric alerts are ignored with a 200.
- `fatal` → Urgent, `error` → High, `warning` → Medium, anything else Low. The Sentry link is attached to the issue.
- Each Sentry issue id is the idempotency key, so a retry, a repeat alert and the "created" event for the same error make **one** Verk issue.

## Rotating the secret

The client secret is compared directly — change it in Sentry and in the deployment together; see [runbooks/secret-rotation.md](../runbooks/secret-rotation.md).
