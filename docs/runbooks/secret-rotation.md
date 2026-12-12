# Runbook: rotating secrets

How to rotate each secret a Verk deployment holds, and what breaks while you
do it. General rule: rotate one secret at a time, verify after each, and watch
`GET /api/health` plus `/t/{team}/settings/system` after the redeploy that
applies the change.

## `AUTH_SECRET`

Signs JWT sessions and derives the keys that encrypt 2FA TOTP secrets and seal
share/collab tokens.

1. **Before rotating on a host where people use two-factor:** TOTP secrets are
   encrypted with a key derived from `AUTH_SECRET`, so after rotation stored
   TOTP secrets can no longer be decrypted. Recovery codes keep working (they
   are stored as plain hashes). Ask 2FA users to turn 2FA off and back on
   after the rotation, or tell them to sign in with a recovery code first.
2. Generate a new value: `openssl rand -base64 32`.
3. Set it in the hosting environment (Vercel env vars) and redeploy.
4. **Effects:** every session is signed out (JWTs no longer verify); SAML
   assertion replay records are keyed independently and keep working; OAuth
   callbacks are unaffected.
5. **Verify:** sign in with password and with each configured provider; confirm
   a 2FA user can complete sign-in.

## `CREDENTIAL_ENCRYPTION_KEY` (integration credential vault)

A 32-byte base64 (or hex) key encrypting stored integration credentials
(AES-256-GCM). **Changing it makes every stored credential undecryptable —
there is no bulk re-encrypt command.**

- **Rotating a credential's value** (the common case): update the credential
  through the vault API (`/api/workspaces/{id}/credentials`, workspace admins).
  The row's `rotatedAt` is stamped; nothing else changes.
- **Rotating the key itself:** set the new key, redeploy, then re-enter the
  value of every stored credential (the vault shows which providers have
  credentials; values are never readable). Plan this as a maintenance window.
  Until a credential is re-entered, its integration fails with
  `CREDENTIAL_ENCRYPTION_UNAVAILABLE`-style errors rather than silently
  misbehaving.

## API keys (`verk_…`)

1. Create a new key with the same role under **Settings → API keys** (or via
   the API).
2. Move each integration to the new key.
3. Revoke the old key. Revocation is immediate and audited; the creator's role
   caps both keys, so demoting or removing the creator takes effect on the new
   key too.

## Service-account credentials (`vksa_…`)

Issued once, stored hashed. Rotate by issuing a new credential for the account
(same scopes/team allowlist, fresh expiry), switching the client, and revoking
the old one. Revocation and expiry are enforced live on every MCP request.

## Webhook signing secrets

A hook's secret is shown once at creation and cannot be read again. To rotate:
create a new hook to the same URL and events (copy the new secret into the
receiver), confirm deliveries arrive and verify, then delete the old hook. Both
creations and deletions are audited.

## Inbound shared secrets (`CRON_SECRET`, `SCIM_TOKEN`, `INTAKE_TOKEN`,
`EMAIL_INTAKE_TOKEN`, `SENTRY_WEBHOOK_SECRET`, `GITHUB_WEBHOOK_SECRET`,
`GITLAB_WEBHOOK_SECRET`, `DEMO_RESET_SECRET`)

Each is compared directly, so rotation is a two-sided change: set the new value
in the deployment environment, update the sender (IdP, GitHub/GitLab, Sentry,
the mail provider, the scheduler) to send it, and redeploy. Expect a brief
window of 401/404s in one direction if the two sides are not changed together.
Webhook senders retry; SCIM clients re-sync.

## `RESEND_API_KEY`, `SLACK_BOT_TOKEN`, `SLACK_SIGNING_SECRET`, `AI_API_KEY`,
`BLOB_READ_WRITE_TOKEN`, `GITHUB_TOKEN`

Standard provider-side rotation: create the new value at the provider, set it
in the deployment, redeploy, then revoke the old value at the provider. Slack's
signing secret must match Slack's app config exactly or every request is
refused as a replay risk.

## Verification checklist after any rotation

- [ ] `GET /api/health` → 200
- [ ] `/t/{team}/settings/system`: no integration shows a broken configuration
- [ ] One real action through the rotated secret succeeded (a sign-in, a
      delivery, a cron call)
- [ ] The old secret is refused
- [ ] The rotation is noted in your change log (and, for Verk versions,
      `CHANGELOG.md` if the rotation required a code change)
