import type { Role } from "@/lib/generated/prisma/client";

import { timingSafeEqual } from "node:crypto";

import { type AuditEvent, recordAudit } from "@/lib/audit";
import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import {
  ACCESS_TOKEN_TTL_SECONDS,
  CODE_TTL_MS,
  clientRegistrationResponse,
  isValidChallenge,
  isValidRedirectUri,
  MAX_REDIRECT_URIS,
  normalizeClientRegistration,
  redirectUriAllowed,
  REFRESH_TOKEN_TTL_SECONDS,
  roleForScope,
  scopeForRole,
  verifyPkce,
} from "@/lib/oauth";
import { assertRole, roleAtLeast } from "@/lib/roles";
import { randomToken, sha256 } from "@/lib/utils";

/**
 * The OAuth server behind Verk's own REST, GraphQL and MCP surfaces: apps (pre-registered by a
 * team admin, or registered by themselves), the consent screen's requests, codes, tokens and
 * their revocation. An access token is an ordinary API key, so every existing check — role,
 * the creator's current membership, team boundary — applies to it unchanged.
 */

export async function listOAuthApps(teamId: string, role: Role) {
  assertRole(role, "ADMIN");

  return prisma.oAuthApp.findMany({
    where: { teamId },
    select: {
      id: true,
      name: true,
      clientId: true,
      redirectUris: true,
      createdAt: true,
      lastUsedAt: true,
      clientSecretHash: true,
      _count: { select: { apiKeys: { where: { revokedAt: null } } } },
    },
    orderBy: { createdAt: "desc" },
  });
}

const checkedRedirectUris = (given: string[]) => {
  const uris = [...new Set(given.map((u) => u.trim()).filter(Boolean))];

  if (!uris.length || uris.length > MAX_REDIRECT_URIS) {
    throw new AuthError(
      `Give 1 to ${MAX_REDIRECT_URIS} redirect URIs`,
      "BAD_REQUEST",
      400,
    );
  }
  if (!uris.every(isValidRedirectUri)) {
    throw new AuthError(
      "Redirect URIs must be https (or http on localhost) with no #fragment",
      "BAD_REQUEST",
      400,
    );
  }

  return uris;
};

const checkedName = (given: string) => {
  const name = given.trim();

  if (!name || name.length > 80) {
    throw new AuthError("Name must be 1 to 80 characters", "BAD_REQUEST", 400);
  }

  return name;
};

export async function createOAuthApp(
  teamId: string,
  userId: string,
  input: { name: string; redirectUris: string[]; confidential?: boolean },
  role: Role,
  actor?: AuditEvent["actor"],
) {
  assertRole(role, "ADMIN");
  const name = checkedName(input.name);
  const uris = checkedRedirectUris(input.redirectUris);
  const clientId = `verk_app_${randomToken(12)}`;
  const secret = input.confidential ? `verk_secret_${randomToken(24)}` : null;
  const app = await prisma.oAuthApp.create({
    data: {
      teamId,
      name,
      clientId,
      clientSecretHash: secret ? await sha256(secret) : null,
      redirectUris: uris,
      tokenEndpointAuthMethod: secret ? "client_secret_post" : "none",
      createdById: userId,
    },
  });

  await recordAudit({
    teamId,
    actor: actor ?? { id: userId },
    action: "oauth_app.created",
    targetType: "oauth_app",
    targetId: app.id,
    summary: `Registered OAuth app "${name}"`,
    metadata: { clientId },
  });

  // The secret is returned once and never stored in the clear.
  return { app, clientSecret: secret };
}

export async function deleteOAuthApp(
  teamId: string,
  appId: string,
  role: Role,
  actor?: AuditEvent["actor"],
) {
  assertRole(role, "ADMIN");
  const app = await prisma.oAuthApp.findFirst({ where: { id: appId, teamId } });

  if (!app) throw new AuthError("App not found", "NOT_FOUND", 404);
  // Deleting the app cascades to its codes and to every token it issued.
  await prisma.oAuthApp.delete({ where: { id: appId } });
  await recordAudit({
    teamId,
    actor,
    action: "oauth_app.deleted",
    targetType: "oauth_app",
    targetId: appId,
    summary: `Deleted OAuth app "${app.name}" and revoked its tokens`,
  });
}

/**
 * Change an app's name or redirect URIs, and give a confidential app a new secret, without
 * deleting it: its existing connections keep working. A new secret is returned once, and the
 * old one stops working the moment this is written. A public client has no secret to rotate.
 */
export async function updateOAuthApp(
  teamId: string,
  appId: string,
  input: {
    name?: string;
    redirectUris?: string[];
    rotateSecret?: boolean;
  },
  role: Role,
  actor?: AuditEvent["actor"],
) {
  assertRole(role, "ADMIN");
  const app = await prisma.oAuthApp.findFirst({ where: { id: appId, teamId } });

  if (!app) throw new AuthError("App not found", "NOT_FOUND", 404);
  const data: {
    name?: string;
    redirectUris?: string[];
    clientSecretHash?: string;
  } = {};

  if (input.name !== undefined) data.name = checkedName(input.name);
  if (input.redirectUris !== undefined)
    data.redirectUris = checkedRedirectUris(input.redirectUris);
  let clientSecret: string | null = null;

  if (input.rotateSecret) {
    if (!app.clientSecretHash)
      throw new AuthError(
        "A public client has no secret to rotate",
        "BAD_REQUEST",
        400,
      );
    clientSecret = `verk_secret_${randomToken(24)}`;
    data.clientSecretHash = await sha256(clientSecret);
  }
  if (!Object.keys(data).length) {
    throw new AuthError("Nothing to change", "BAD_REQUEST", 400);
  }
  const updated = await prisma.oAuthApp.update({
    where: { id: appId },
    data,
    select: {
      id: true,
      name: true,
      clientId: true,
      redirectUris: true,
      createdAt: true,
      clientSecretHash: true,
    },
  });

  await recordAudit({
    teamId,
    actor,
    action: "oauth_app.updated",
    targetType: "oauth_app",
    targetId: appId,
    summary: `Changed OAuth app "${updated.name}"`,
    metadata: {
      clientId: updated.clientId,
      ...(data.name !== undefined ? { renamed: true } : {}),
      ...(data.redirectUris !== undefined
        ? { redirectUris: data.redirectUris.length }
        : {}),
      ...(clientSecret ? { rotated: true } : {}),
    },
  });

  // A new secret is returned once and never stored in the clear.
  return { app: updated, clientSecret };
}

/** A client that registered itself is pruned after this many days if nobody ever approved it. */
export const DYNAMIC_CLIENT_IDLE_DAYS = 30;

/**
 * Dynamic client registration (RFC 7591). An MCP host registers itself with no admin involved,
 * which is what lets a person connect one with the URL alone. The client belongs to no team:
 * the person chooses one on the consent screen. The secret of a confidential client is returned
 * once and never stored in the clear.
 */
export async function registerDynamicClient(
  raw: unknown,
  context: { ip?: string | null } = {},
) {
  const checked = normalizeClientRegistration(raw);

  if (!checked.ok) {
    // The RFC 7591 error code travels in `code`, the reason in the message.
    throw new AuthError(checked.description, checked.error, 400);
  }
  const clientId = `verk_app_${randomToken(12)}`;
  const confidential = checked.client.tokenEndpointAuthMethod !== "none";
  const secret = confidential ? `verk_secret_${randomToken(24)}` : null;
  const app = await prisma.oAuthApp.create({
    data: {
      teamId: null,
      isDynamic: true,
      name: checked.client.name,
      clientId,
      clientSecretHash: secret ? await sha256(secret) : null,
      redirectUris: checked.client.redirectUris,
      grantTypes: checked.client.grantTypes,
      responseTypes: checked.client.responseTypes,
      tokenEndpointAuthMethod: checked.client.tokenEndpointAuthMethod,
    },
  });

  logger.info("oauth.client.registered", {
    clientId: app.clientId,
    confidential,
    grantTypes: app.grantTypes,
    ip: context.ip ?? null,
  });

  return clientRegistrationResponse(app, secret);
}

/**
 * Who is asking at the token or the revocation endpoint. A public client sends its id alone; a
 * confidential one adds its secret. Anything else is `invalid_client`, with the same answer for
 * an unknown id and a wrong secret, so neither can be probed for.
 */
export async function authenticateClient(params: {
  clientId: string;
  clientSecret?: string | null;
}) {
  const app = await prisma.oAuthApp.findUnique({
    where: { clientId: params.clientId },
  });

  if (!app) throw new AuthError("invalid_client", "UNAUTHORIZED", 401);

  if (app.clientSecretHash) {
    const given = params.clientSecret ? await sha256(params.clientSecret) : "";

    if (!given || !safeEqual(given, app.clientSecretHash)) {
      throw new AuthError("invalid_client", "UNAUTHORIZED", 401);
    }
  }

  return app;
}

/** What the consent screen needs, after checking the request is well formed. */
export async function getAuthorizeRequest(params: {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  codeChallengeMethod: string;
}) {
  const app = await prisma.oAuthApp.findUnique({
    where: { clientId: params.clientId },
    include: { team: { select: { id: true, name: true, slug: true } } },
  });

  // Until the redirect URI is proven registered we must never redirect to it.
  if (!app || !redirectUriAllowed(app.redirectUris, params.redirectUri)) {
    throw new AuthError("Unknown app or redirect URI", "BAD_REQUEST", 400);
  }
  if (params.codeChallengeMethod !== "S256") {
    throw new AuthError(
      "Only code_challenge_method=S256 is supported",
      "BAD_REQUEST",
      400,
    );
  }
  if (!isValidChallenge(params.codeChallenge)) {
    throw new AuthError("Invalid code_challenge", "BAD_REQUEST", 400);
  }

  return app;
}

/**
 * The signed-in user approved: issue a one-time code bound to this app, URI, challenge, scope
 * and team. A registered app is bound to its team; a self-registered one takes the team the
 * person chose, and they must be a member of it.
 */
export async function issueCode(params: {
  appId: string;
  userId: string;
  teamId?: string | null;
  redirectUri: string;
  codeChallenge: string;
  scope: string;
}) {
  const app = await prisma.oAuthApp.findUnique({
    where: { id: params.appId },
    select: { teamId: true },
  });

  if (!app) throw new AuthError("Unknown app", "BAD_REQUEST", 400);

  const teamId = app.teamId ?? params.teamId ?? null;

  if (!teamId) {
    throw new AuthError("Choose a team for this app", "BAD_REQUEST", 400);
  }
  const membership = await prisma.membership.findFirst({
    where: { teamId, userId: params.userId },
    select: { id: true },
  });

  if (!membership) {
    throw new AuthError("You are not a member of this team", "FORBIDDEN", 403);
  }
  const code = `verk_code_${randomToken(24)}`;

  await prisma.oAuthCode.create({
    data: {
      codeHash: await sha256(code),
      appId: params.appId,
      userId: params.userId,
      redirectUri: params.redirectUri,
      codeChallenge: params.codeChallenge,
      scope: params.scope,
      teamId,
      expiresAt: new Date(Date.now() + CODE_TTL_MS),
    },
  });

  return code;
}

function safeEqual(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);

  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * Exchange a code for a token. The code is deleted first, so it works once even if two
 * requests race. The token is an ordinary API key (so every existing check applies), limited
 * to the role the scope allows and to the user's own current role, and it expires.
 */
export async function exchangeCode(params: {
  clientId: string;
  clientSecret?: string | null;
  code: string;
  redirectUri: string;
  codeVerifier: string;
}) {
  const app = await authenticateClient({
    clientId: params.clientId,
    clientSecret: params.clientSecret,
  });
  const codeHash = await sha256(params.code);
  const row = await prisma.oAuthCode.findUnique({ where: { codeHash } });
  const consumed = row
    ? await prisma.oAuthCode.deleteMany({ where: { codeHash } })
    : { count: 0 };

  if (
    !row ||
    consumed.count !== 1 ||
    row.appId !== app.id ||
    row.expiresAt.getTime() < Date.now() ||
    row.redirectUri !== params.redirectUri ||
    !verifyPkce(params.codeVerifier, row.codeChallenge)
  ) {
    throw new AuthError("invalid_grant", "BAD_REQUEST", 400);
  }
  // The team is the one the person approved; a code from before the choice existed uses the app's.
  const teamId = row.teamId ?? app.teamId;

  if (!teamId) throw new AuthError("invalid_grant", "BAD_REQUEST", 400);

  const membership = await prisma.membership.findFirst({
    where: { teamId, userId: row.userId },
    select: { id: true },
  });

  if (!membership) throw new AuthError("invalid_grant", "BAD_REQUEST", 400);

  return issueTokens({ app, userId: row.userId, teamId, scope: row.scope });
}

/**
 * A grant as a row and as a token response. One row stands for the whole connection: a refresh
 * rewrites it in place (see `refreshAccessToken`), so revoking the row ends everything at once.
 * The access token expires; the refresh credential that replaces it lasts longer and restarts
 * its window on every use.
 */
async function issueTokens(params: {
  app: { id: string; name: string; clientId: string; grantTypes: string[] };
  userId: string;
  teamId: string;
  scope: string;
}) {
  const accessToken = `verk_${randomToken(24)}`;
  const refresh = params.app.grantTypes.includes("refresh_token")
    ? `vkr_${randomToken(32)}`
    : null;
  const now = Date.now();

  await prisma.apiKey.create({
    data: {
      teamId: params.teamId,
      name: `OAuth: ${params.app.name}`,
      prefix: accessToken.slice(0, 12),
      keyHash: await sha256(accessToken),
      role: roleForScope(params.scope),
      createdById: params.userId,
      oauthAppId: params.app.id,
      expiresAt: new Date(now + ACCESS_TOKEN_TTL_SECONDS * 1000),
      ...(refresh
        ? {
            refreshTokenHash: await sha256(refresh),
            refreshExpiresAt: new Date(now + REFRESH_TOKEN_TTL_SECONDS * 1000),
          }
        : {}),
    },
  });
  await prisma.oAuthApp.update({
    where: { id: params.app.id },
    data: { lastUsedAt: new Date(now) },
  });
  await recordAudit({
    teamId: params.teamId,
    actor: { id: params.userId },
    action: "oauth_token.created",
    targetType: "oauth_app",
    targetId: params.app.id,
    summary: `Authorized "${params.app.name}" (${params.scope})`,
    metadata: { scope: params.scope, clientId: params.app.clientId },
  });

  return {
    access_token: accessToken,
    token_type: "Bearer",
    expires_in: ACCESS_TOKEN_TTL_SECONDS,
    ...(refresh ? { refresh_token: refresh } : {}),
    scope: params.scope,
    team_id: params.teamId,
  };
}

/**
 * The refresh grant (RFC 6749 §6): a new access token for a connection, and a new refresh
 * credential in its place. The row is rewritten in place, so the old access token stops working
 * at once; of two refreshes that race with the same credential exactly one wins, because the
 * update is a compare-and-set. A scope may narrow to `read`, never widen.
 */
export async function refreshAccessToken(params: {
  clientId: string;
  clientSecret?: string | null;
  refreshToken: string;
  scope?: "read" | "write" | null;
}) {
  const app = await authenticateClient({
    clientId: params.clientId,
    clientSecret: params.clientSecret,
  });

  if (!app.grantTypes.includes("refresh_token")) {
    throw new AuthError("unauthorized_client", "BAD_REQUEST", 400);
  }
  const row = await prisma.apiKey.findFirst({
    where: {
      refreshTokenHash: await sha256(params.refreshToken),
      revokedAt: null,
    },
  });
  const now = Date.now();

  if (
    !row ||
    row.oauthAppId !== app.id ||
    !row.refreshExpiresAt ||
    row.refreshExpiresAt.getTime() <= now
  ) {
    throw new AuthError("invalid_grant", "BAD_REQUEST", 400);
  }

  const role = params.scope === "read" ? "GUEST" : row.role;

  if (params.scope === "write" && row.role === "GUEST") {
    throw new AuthError("invalid_scope", "BAD_REQUEST", 400);
  }
  // A grant lasts as long as the membership it was given for. A user who left the team, or
  // lost it with the key's role, cannot refresh their way back in; the row is ended here.
  const member = await prisma.membership.findUnique({
    where: { userId_teamId: { userId: row.createdById, teamId: row.teamId } },
    include: { user: { select: { disabled: true } } },
  });

  if (
    !member ||
    member.user.disabled ||
    (row.role !== "GUEST" && !roleAtLeast(member.role, row.role))
  ) {
    await prisma.apiKey.updateMany({
      where: { id: row.id, revokedAt: null },
      data: { revokedAt: new Date(), refreshTokenHash: null },
    });
    throw new AuthError("invalid_grant", "BAD_REQUEST", 400);
  }

  const accessToken = `verk_${randomToken(24)}`;
  const refreshToken = `vkr_${randomToken(32)}`;
  const rotated = await prisma.apiKey.updateMany({
    where: {
      id: row.id,
      refreshTokenHash: row.refreshTokenHash,
      revokedAt: null,
    },
    data: {
      prefix: accessToken.slice(0, 12),
      keyHash: await sha256(accessToken),
      role,
      expiresAt: new Date(now + ACCESS_TOKEN_TTL_SECONDS * 1000),
      refreshTokenHash: await sha256(refreshToken),
      refreshExpiresAt: new Date(now + REFRESH_TOKEN_TTL_SECONDS * 1000),
      lastUsedAt: new Date(now),
    },
  });

  if (rotated.count !== 1) {
    throw new AuthError("invalid_grant", "BAD_REQUEST", 400);
  }

  // The rotation is attributed to the person the connection acts as, with the client that
  // asked, so a team's log shows every credential a connection used.
  await recordAudit({
    teamId: row.teamId,
    actor: { id: row.createdById },
    action: "oauth_token.rotated",
    targetType: "api_key",
    targetId: row.id,
    summary: `Refreshed OAuth access for "${app.name}"`,
    metadata: { clientId: app.clientId, scope: scopeForRole(role) },
  });

  return {
    access_token: accessToken,
    token_type: "Bearer",
    expires_in: ACCESS_TOKEN_TTL_SECONDS,
    refresh_token: refreshToken,
    scope: scopeForRole(role),
    team_id: row.teamId,
  };
}

/** Housekeeping for the daily cron: drop expired, never-redeemed codes. */
export async function pruneOAuthCodes(): Promise<number> {
  const result = await prisma.oAuthCode.deleteMany({
    where: { expiresAt: { lt: new Date() } },
  });

  return result.count;
}

/**
 * Drop self-registered clients that nobody ever approved after DYNAMIC_CLIENT_IDLE_DAYS, so
 * open registration cannot grow the table without end: a client nobody approved, or one
 * whose connections were all revoked, goes once it has been idle for DYNAMIC_CLIENT_IDLE_DAYS.
 * A client still in use keeps at least one unrevoked connection.
 */
export async function pruneOAuthClients(): Promise<number> {
  const idleSince = new Date(
    Date.now() - DYNAMIC_CLIENT_IDLE_DAYS * 86_400_000,
  );
  const result = await prisma.oAuthApp.deleteMany({
    where: {
      isDynamic: true,
      createdAt: { lt: idleSince },
      OR: [{ lastUsedAt: null }, { lastUsedAt: { lt: idleSince } }],
      apiKeys: { none: { revokedAt: null } },
      codes: { none: {} },
    },
  });

  return result.count;
}

/**
 * Token revocation (RFC 7009). The credential ends the whole connection it belongs to: access
 * and refresh together. The hint only picks which lookup runs first. A token that is unknown,
 * already revoked or another client's answers the same way — 200 and nothing said — so the
 * endpoint reveals nothing about what exists.
 */
export async function revokeToken(params: {
  clientId: string;
  clientSecret?: string | null;
  token: string;
  tokenTypeHint?: string | null;
}) {
  const app = await authenticateClient({
    clientId: params.clientId,
    clientSecret: params.clientSecret,
  });
  const hash = await sha256(params.token);
  const asAccess = { keyHash: hash, oauthAppId: app.id };
  const asRefresh = { refreshTokenHash: hash, oauthAppId: app.id };
  const [first, second] =
    params.tokenTypeHint === "refresh_token"
      ? [asRefresh, asAccess]
      : [asAccess, asRefresh];
  const row =
    (await prisma.apiKey.findFirst({ where: first })) ??
    (await prisma.apiKey.findFirst({ where: second }));

  if (!row || row.revokedAt) return;

  await prisma.apiKey.update({
    where: { id: row.id },
    data: { revokedAt: new Date(), refreshTokenHash: null },
  });
  await recordAudit({
    teamId: row.teamId,
    actor: { id: row.createdById },
    action: "oauth_token.revoked",
    targetType: "api_key",
    targetId: row.id,
    summary: `Revoked OAuth access for "${app.name}"`,
    metadata: { clientId: app.clientId, revokedBy: "client" },
  });
}

/**
 * The apps still able to act as this person through OAuth, one row per connection, newest
 * first. These are what Account → Connected apps lists and lets the person revoke.
 */
export async function listConnectedApps(userId: string) {
  return prisma.apiKey.findMany({
    where: {
      createdById: userId,
      oauthAppId: { not: null },
      revokedAt: null,
    },
    include: {
      oauthApp: { select: { name: true, isDynamic: true } },
      team: { select: { name: true, slug: true } },
    },
    orderBy: { createdAt: "desc" },
    take: 100,
  });
}

/** Revoke one of the person's own connections. Only the person it acts as can do this. */
export async function revokeConnectedApp(userId: string, keyId: string) {
  const key = await prisma.apiKey.findFirst({
    where: {
      id: keyId,
      createdById: userId,
      oauthAppId: { not: null },
      revokedAt: null,
    },
    include: { oauthApp: { select: { name: true } } },
  });

  if (!key || !key.oauthApp) {
    throw new AuthError("Connection not found", "NOT_FOUND", 404);
  }
  await prisma.apiKey.update({
    where: { id: key.id },
    data: { revokedAt: new Date(), refreshTokenHash: null },
  });
  await recordAudit({
    teamId: key.teamId,
    actor: { id: userId },
    action: "oauth_token.revoked",
    targetType: "api_key",
    targetId: key.id,
    summary: `Revoked OAuth access for "${key.oauthApp.name}"`,
    metadata: { revokedBy: "user" },
  });
}

/**
 * Every OAuth connection that can act on a team right now — through an app the team registered
 * or one that registered itself — with who it acts as and what it may do. This is what a team
 * admin sees and revokes; the person sees their own under Account → Connected apps.
 */
export async function listTeamOAuthGrants(teamId: string, role: Role) {
  assertRole(role, "ADMIN");

  return prisma.apiKey.findMany({
    where: { teamId, oauthAppId: { not: null }, revokedAt: null },
    select: {
      id: true,
      name: true,
      role: true,
      createdAt: true,
      lastUsedAt: true,
      expiresAt: true,
      refreshExpiresAt: true,
      createdBy: { select: { id: true, name: true, email: true } },
      oauthApp: { select: { name: true, isDynamic: true, clientId: true } },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 500,
  });
}

/** A team admin ends one connection to their team. Only the person it acts as, a team admin or the client can. */
export async function revokeTeamOAuthGrant(
  teamId: string,
  keyId: string,
  role: Role,
  actor?: AuditEvent["actor"],
) {
  assertRole(role, "ADMIN");
  const key = await prisma.apiKey.findFirst({
    where: { id: keyId, teamId, oauthAppId: { not: null }, revokedAt: null },
    include: {
      oauthApp: { select: { name: true, clientId: true } },
      createdBy: { select: { name: true, email: true } },
    },
  });

  if (!key || !key.oauthApp) {
    throw new AuthError("Connection not found", "NOT_FOUND", 404);
  }
  await prisma.apiKey.update({
    where: { id: key.id },
    data: { revokedAt: new Date(), refreshTokenHash: null },
  });
  await recordAudit({
    teamId,
    actor,
    action: "oauth_token.revoked",
    targetType: "api_key",
    targetId: key.id,
    summary: `Revoked "${key.oauthApp.name}" acting as ${key.createdBy.name ?? key.createdBy.email}`,
    metadata: { clientId: key.oauthApp.clientId, revokedBy: "team_admin" },
  });
}

/**
 * Every OAuth connection into any team of a workspace, for a workspace administrator: the app,
 * whether it registered itself, who it acts as, the team, and what it may do.
 */
export async function listWorkspaceOAuthGrants(
  workspaceId: string,
  role: Role,
) {
  assertRole(role, "ADMIN");

  return prisma.apiKey.findMany({
    where: {
      oauthAppId: { not: null },
      revokedAt: null,
      team: { workspaceId },
    },
    select: {
      id: true,
      role: true,
      createdAt: true,
      lastUsedAt: true,
      createdBy: { select: { id: true, name: true, email: true } },
      oauthApp: { select: { name: true, isDynamic: true } },
      team: { select: { id: true, name: true } },
    },
    orderBy: [{ lastUsedAt: "desc" }, { createdAt: "desc" }],
    take: 500,
  });
}

/** A workspace administrator ends one connection into their workspace, whoever approved it. */
export async function revokeWorkspaceOAuthGrant(
  workspaceId: string,
  keyId: string,
  role: Role,
  actor?: AuditEvent["actor"],
) {
  assertRole(role, "ADMIN");
  const key = await prisma.apiKey.findFirst({
    where: {
      id: keyId,
      oauthAppId: { not: null },
      revokedAt: null,
      team: { workspaceId },
    },
    include: {
      oauthApp: { select: { name: true, clientId: true } },
      createdBy: { select: { name: true, email: true } },
    },
  });

  if (!key || !key.oauthApp) {
    throw new AuthError("Connection not found", "NOT_FOUND", 404);
  }
  await prisma.apiKey.update({
    where: { id: key.id },
    data: { revokedAt: new Date(), refreshTokenHash: null },
  });
  await recordAudit({
    teamId: key.teamId,
    actor,
    action: "oauth_token.revoked",
    targetType: "api_key",
    targetId: key.id,
    summary: `Revoked "${key.oauthApp.name}" acting as ${key.createdBy.name ?? key.createdBy.email}`,
    metadata: { clientId: key.oauthApp.clientId, revokedBy: "workspace_admin" },
  });
}
