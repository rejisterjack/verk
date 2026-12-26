# SAML and SCIM

Enterprise sign-in and user provisioning. Both stay off until their variables are set — with the `SAML_*` variables unset nothing changes, and the `/api/scim/*` routes answer 404 without `SCIM_TOKEN`.

## SCIM

All `/api/scim/*` routes need `Authorization: Bearer $SCIM_TOKEN` and answer with RFC 7644 `application/scim+json` bodies, including errors.

- **Users.** `GET/POST /Users`, `GET/PUT/PATCH/DELETE /Users/{id}`. `POST` needs only `userName`; add `teamId` to also add a membership. `GET /Users?filter=userName eq "a@b.co"` finds a user. `active:false` (PATCH) or `DELETE` deactivates the user: their sessions, password and OAuth logins, SAML logins and API keys all stop working.
- **Groups.** A group is a Verk team and its `id` is the team id. `GET /Groups` (with `filter=displayName eq "Acme"` and pagination), `GET /Groups/{id}` (lists `members` by user id), `PATCH /Groups/{id}` (RFC 7644 `add`, `remove` and `replace` on `members`, including `members[value eq "<id>"]`), `PUT /Groups/{id}` (replace the member list), and `DELETE /Groups/{id}` (empties the group). `POST /Groups` _links_ to an existing team by `displayName` or `externalId`; it never creates a team, because a team needs an owner.
- **Rules.** New members get `MEMBER`; existing members keep their role. **Owners are never removed or demoted**, whatever the IdP sends. Unknown users are skipped, not created. Members match by user id, and by email for older clients. The old `PATCH /Groups?id=<teamId>` form still works.
- **Team role mapping.** A team's `scimGroupRoles` setting maps SCIM group display names to `MEMBER` or `ADMIN`; `OWNER` is never assigned through SCIM.
- Discovery: `GET /ServiceProviderConfig` and `GET /ResourceTypes`.
- Check a live server with `SCIM_TOKEN=... SCIM_TEAM_NAME="Acme" bun run scim:smoke`.

## SAML single sign-on

Built and tested against Google Workspace; any SAML 2.0 IdP that signs its assertions works. Auth.js has no SAML provider, so Verk validates the IdP's response itself (`@node-saml/node-saml`) and hands a 60-second signed ticket to a `saml` credentials provider.

1. In the Google Admin console go to **Apps → Web and mobile apps → Add app → Add custom SAML app**.
2. Copy Google's **SSO URL** and **certificate** into `SAML_IDP_SSO_URL` and `SAML_IDP_CERT` (optionally its **Entity ID** into `SAML_IDP_ISSUER`).
3. Give Google the **ACS URL** `{AUTH_URL}/api/auth/saml/acs` and **Entity ID** `{AUTH_URL}/api/auth/saml/metadata` (the metadata is served at that URL). Set **Name ID format** to `EMAIL` and **Name ID** to the primary email.
4. Turn the app **ON** for your users in Google.
5. Optional: set `SAML_ALLOWED_DOMAINS=acme.com` to accept only your domain.

The login page then shows **Continue with SAML**. A first-time user is created and lands on onboarding. SAML is checked for signature, audience, validity window, `InResponseTo` and replay (assertion and request ids are stored in `SamlSeen`, so a captured response cannot be reused, even across serverless instances). A SCIM-deactivated user cannot sign in. SAML is refused on a private host (`AUTH_ALLOWED_GITHUB`), so that allowlist stays authoritative.

## How the pieces interact

- A **private host** (`AUTH_ALLOWED_GITHUB` set) allows only the listed GitHub accounts; password, SAML and OIDC sign-in are closed there.
- **SCIM deactivation** blocks every sign-in path for that user at once — see [architecture.md](../architecture.md#authentication) for the full auth stack.

## Rotation

`SCIM_TOKEN` and the SAML certificates are compared directly, so rotation is a two-sided change — see [runbooks/secret-rotation.md](../runbooks/secret-rotation.md).
