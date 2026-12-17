/**
 * Pure OAuth helpers: PKCE, redirect-URI matching, scopes, client registration. The database
 * side is in `lib/services/oauth.ts`.
 *
 * We implement the authorization-code flow with PKCE (RFC 7636, S256 only; `plain` is refused).
 * Redirect URIs are compared exactly, never by prefix, with one exception RFC 8252 asks for: a
 * native app's loopback redirect may change its port. They must be https (or http on loopback),
 * or a desktop app's private-use URI scheme (`cursor://...`, `vscode://...`).
 */

import { createHash, timingSafeEqual } from "node:crypto";

export const SCOPES = {
  read: "Read issues, projects and comments",
  write: "Read and change issues, projects and comments",
} as const;

export type Scope = keyof typeof SCOPES;

/** The scopes an MCP client is offered, space-separated as the challenge and the request carry them. */
export const DEFAULT_SCOPE = "read write";

export const CODE_TTL_MS = 10 * 60_000;
export const MAX_REDIRECT_URIS = 10;

/**
 * How long a connection lasts without the person coming back. The access token works for a week;
 * the refresh credential that replaces it for thirty days, and every refresh restarts that window,
 * so a client in regular use stays signed in while an idle one is asked again.
 */
export const ACCESS_TOKEN_TTL_SECONDS = 7 * 24 * 3_600;
export const REFRESH_TOKEN_TTL_SECONDS = 30 * 24 * 3_600;

/** The grants the authorization server answers, and how a client may authenticate at the token endpoint. */
export const GRANT_TYPES = ["authorization_code", "refresh_token"] as const;
export const TOKEN_ENDPOINT_AUTH_METHODS = [
  "none",
  "client_secret_post",
  "client_secret_basic",
] as const;

export const CLIENT_NAME_MAX_LENGTH = 80;

/**
 * The scope a client asked for. An MCP client sends back what the challenge advertised
 * (`read write`), and some add tokens of their own (`offline_access`): tokens are read one by
 * one, `write` includes `read`, and anything unknown is ignored. No known token at all is a
 * scope this server does not issue.
 */
export function parseScope(raw: string | null | undefined): Scope | null {
  const wanted = (raw ?? "").trim();

  if (!wanted) return "read";

  const tokens = wanted.split(/[\s,]+/);

  if (tokens.includes("write")) return "write";
  if (tokens.includes("read")) return "read";

  return null;
}

/** `read` tokens may only be used by the app as a guest-level key; `write` as a member. */
export function roleForScope(scope: string): "GUEST" | "MEMBER" {
  return scope === "write" ? "MEMBER" : "GUEST";
}

/** The scope a token's role grants, for the token response and for a refresh. */
export function scopeForRole(role: string): Scope {
  return role === "GUEST" ? "read" : "write";
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

function isLoopbackHost(hostname: string): boolean {
  return LOOPBACK_HOSTS.has(hostname);
}

/** Schemes a redirect must never use, whatever follows them. */
const REFUSED_SCHEMES = new Set([
  "http",
  "https",
  "ws",
  "wss",
  "file",
  "javascript",
  "data",
  "blob",
  "about",
  "chrome",
  "chrome-extension",
  "moz-extension",
]);

function isPrivateUseScheme(uri: string): boolean {
  const match = /^([a-z][a-z0-9+.-]*):\/\//i.exec(uri);

  return match !== null && !REFUSED_SCHEMES.has(match[1].toLowerCase());
}

export function isValidRedirectUri(uri: string): boolean {
  let url: URL;

  try {
    url = new URL(uri);
  } catch {
    return false;
  }
  if (url.hash) return false; // fragments are not allowed in redirect URIs
  if (url.username || url.password) return false;
  if (url.protocol === "https:") return true;

  if (url.protocol === "http:") return isLoopbackHost(url.hostname);

  // RFC 8252 §7.1: a desktop app claims its own scheme (cursor://, vscode://, zed://). It must
  // name a host, and the code is still useless without the PKCE verifier.
  return isPrivateUseScheme(uri) && url.host !== "";
}

/**
 * Whether a redirect URI may be used. An exact match against the registered list; failing that,
 * RFC 8252 §7.3: a loopback redirect registered with one port may arrive on another, as long as
 * scheme, host, path and query are the same.
 */
export function redirectUriAllowed(registered: string[], uri: string): boolean {
  if (registered.includes(uri)) return true;

  let url: URL;

  try {
    url = new URL(uri);
  } catch {
    return false;
  }

  if (url.protocol !== "http:" || !isLoopbackHost(url.hostname)) {
    return false;
  }

  return registered.some((candidate) => {
    try {
      const known = new URL(candidate);

      return (
        known.protocol === url.protocol &&
        known.hostname === url.hostname &&
        known.pathname === url.pathname &&
        known.search === url.search &&
        !known.hash
      );
    } catch {
      return false;
    }
  });
}

/** BASE64URL(SHA256(verifier)), what the client sends as `code_challenge`. */
export function s256(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

/** RFC 7636: a verifier is 43 to 128 characters from `A-Z a-z 0-9 - . _ ~`. */
export function isValidVerifier(verifier: string): boolean {
  return /^[A-Za-z0-9\-._~]{43,128}$/.test(verifier);
}

/** A challenge is a 43-character base64url SHA-256 digest. */
export function isValidChallenge(challenge: string): boolean {
  return /^[A-Za-z0-9\-_]{43}$/.test(challenge);
}

export function verifyPkce(verifier: string, challenge: string): boolean {
  if (!isValidVerifier(verifier) || !isValidChallenge(challenge)) return false;
  const expected = Buffer.from(s256(verifier));
  const given = Buffer.from(challenge);

  return expected.length === given.length && timingSafeEqual(expected, given);
}

/** Add `code` / `state` (or `error`) to a redirect URI without disturbing its existing query. */
export function redirectWith(
  uri: string,
  params: Record<string, string | undefined>,
): string {
  const url = new URL(uri);

  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) url.searchParams.set(key, value);
  }

  return url.toString();
}

export type ClientRegistration = {
  name: string;
  redirectUris: string[];
  grantTypes: string[];
  responseTypes: string[];
  tokenEndpointAuthMethod: (typeof TOKEN_ENDPOINT_AUTH_METHODS)[number];
};

export type RegistrationCheck =
  | { ok: true; client: ClientRegistration }
  | {
      ok: false;
      error: "invalid_redirect_uri" | "invalid_client_metadata";
      description: string;
    };

function refused(
  error: "invalid_redirect_uri" | "invalid_client_metadata",
  description: string,
): RegistrationCheck {
  return { ok: false, error, description };
}

function isListOfStrings(value: unknown): value is string[] {
  return (
    Array.isArray(value) && value.every((item) => typeof item === "string")
  );
}

/**
 * Dynamic client registration (RFC 7591 §2): what an MCP client sends when it registers itself.
 * Only what this server can honour is accepted — http(s) or private-scheme redirect URIs, the
 * authorization-code grant with optional refresh, response type `code`, and a public or a
 * secret-bearing client. Everything a client may leave out gets the value the spec gives it.
 */
export function normalizeClientRegistration(raw: unknown): RegistrationCheck {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return refused("invalid_client_metadata", "The body must be a JSON object");
  }
  const body = raw as Record<string, unknown>;

  if (body.redirect_uris === undefined) {
    return refused("invalid_client_metadata", "redirect_uris is required");
  }
  if (!isListOfStrings(body.redirect_uris) || body.redirect_uris.length === 0) {
    return refused(
      "invalid_redirect_uri",
      "redirect_uris must be a non-empty list of strings",
    );
  }
  const redirectUris = [
    ...new Set(body.redirect_uris.map((uri) => uri.trim())),
  ];

  if (redirectUris.length > MAX_REDIRECT_URIS) {
    return refused(
      "invalid_redirect_uri",
      `Give 1 to ${MAX_REDIRECT_URIS} redirect URIs`,
    );
  }
  if (redirectUris.some((uri) => !isValidRedirectUri(uri))) {
    return refused(
      "invalid_redirect_uri",
      "Redirect URIs must be https, http on loopback, or a private URI scheme, with no #fragment",
    );
  }

  const grantTypes =
    body.grant_types === undefined ? [...GRANT_TYPES] : body.grant_types;

  if (
    !isListOfStrings(grantTypes) ||
    grantTypes.length === 0 ||
    !grantTypes.every((grant) =>
      (GRANT_TYPES as readonly string[]).includes(grant),
    )
  ) {
    return refused(
      "invalid_client_metadata",
      "grant_types may only name authorization_code and refresh_token",
    );
  }

  const responseTypes =
    body.response_types === undefined ? ["code"] : body.response_types;

  if (
    !isListOfStrings(responseTypes) ||
    responseTypes.length !== 1 ||
    responseTypes[0] !== "code"
  ) {
    return refused(
      "invalid_client_metadata",
      'Only response_types ["code"] is supported',
    );
  }

  const method =
    body.token_endpoint_auth_method === undefined
      ? "none"
      : body.token_endpoint_auth_method;

  if (
    typeof method !== "string" ||
    !(TOKEN_ENDPOINT_AUTH_METHODS as readonly string[]).includes(method)
  ) {
    return refused(
      "invalid_client_metadata",
      `token_endpoint_auth_method must be one of: ${TOKEN_ENDPOINT_AUTH_METHODS.join(", ")}`,
    );
  }

  const givenName =
    typeof body.client_name === "string" ? body.client_name.trim() : "";

  return {
    ok: true,
    client: {
      name: givenName
        ? givenName.slice(0, CLIENT_NAME_MAX_LENGTH)
        : "MCP client",
      redirectUris,
      grantTypes: [...new Set(grantTypes)],
      responseTypes: ["code"],
      tokenEndpointAuthMethod:
        method as ClientRegistration["tokenEndpointAuthMethod"],
    },
  };
}

/** The registration response (RFC 7591 §3.2.1): the client's metadata as this server stored it. */
export function clientRegistrationResponse(
  client: {
    clientId: string;
    name: string;
    redirectUris: string[];
    grantTypes: string[];
    responseTypes: string[];
    tokenEndpointAuthMethod: string;
    createdAt: Date;
  },
  clientSecret: string | null,
) {
  return {
    client_id: client.clientId,
    ...(clientSecret
      ? {
          client_secret: clientSecret,
          // 0 means the secret does not expire.
          client_secret_expires_at: 0,
        }
      : {}),
    client_id_issued_at: Math.floor(client.createdAt.getTime() / 1000),
    redirect_uris: client.redirectUris,
    grant_types: client.grantTypes,
    response_types: client.responseTypes,
    token_endpoint_auth_method: client.tokenEndpointAuthMethod,
    client_name: client.name,
  };
}

/**
 * RFC 6749 §2.3.1 client credentials in a Basic header. Both parts are form-urlencoded before
 * they are encoded, so a secret with `:` or `%` survives. Null when the header is not Basic or
 * does not decode.
 */
export function basicClientCredentials(
  header: string | null | undefined,
): { clientId: string; clientSecret: string } | null {
  if (!header || !/^Basic /i.test(header)) return null;

  try {
    const decoded = Buffer.from(
      header.replace(/^Basic /i, ""),
      "base64",
    ).toString("utf8");
    const separator = decoded.indexOf(":");

    if (separator < 0) return null;

    const part = (value: string) =>
      decodeURIComponent(value.replace(/\+/g, " "));

    return {
      clientId: part(decoded.slice(0, separator)),
      clientSecret: part(decoded.slice(separator + 1)),
    };
  } catch {
    return null;
  }
}

/** An OAuth error response (RFC 6749 §5.2): never cached, and never informative about secrets. */
export function oauthError(
  error: string,
  status: number,
  description?: string,
): Response {
  return Response.json(
    { error, ...(description ? { error_description: description } : {}) },
    {
      status,
      headers: {
        "Cache-Control": "no-store",
        Pragma: "no-cache",
        ...(status === 401 ? { "WWW-Authenticate": 'Basic realm="verk"' } : {}),
      },
    },
  );
}

/**
 * RFC 8707: the `resource` an MCP client asks its token for. Verk is its own
 * audience, so the answer is this deployment's origin or one of its MCP
 * endpoints; anything else is refused (`invalid_target`) rather than ignored.
 * Returns the canonical form, or null when the value is not one of ours.
 */
export function canonicalResource(
  raw: string | null | undefined,
  issuer: string,
): string | null {
  if (!raw) return null;

  let url: URL;
  let base: URL;

  try {
    url = new URL(raw);
    base = new URL(issuer);
  } catch {
    return null;
  }

  if (url.hash || url.origin !== base.origin) return null;

  const path = url.pathname.replace(/\/+$/, "");

  if (path !== "" && path !== "/api/mcp" && !path.startsWith("/api/mcp/"))
    return null;

  return `${url.origin}${path}`;
}
