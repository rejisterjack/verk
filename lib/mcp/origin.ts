/**
 * The Origin check the Streamable HTTP transport asks for, as protection
 * against DNS rebinding. Server-side agents send no `Origin` and pass. A
 * browser page that does send one must be this deployment itself, or an origin
 * the operator listed (`MCP_ALLOWED_ORIGINS`, comma-separated) — a list that
 * also covers a gateway or an in-browser host. In development, anything on
 * loopback passes, so the MCP Inspector and similar tools work out of the box.
 */

function isLoopback(hostname: string): boolean {
  return (
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "[::1]" ||
    hostname === "::1"
  );
}

function toOrigin(value: string | undefined): string | null {
  if (!value) return null;

  try {
    return new URL(value.trim()).origin;
  } catch {
    return null;
  }
}

/** The origins an operator allows beside this deployment's own. */
export function allowedOrigins(
  env: Record<string, string | undefined> = process.env,
): string[] {
  const listed = (env.MCP_ALLOWED_ORIGINS ?? "")
    .split(",")
    .map(toOrigin)
    .filter((origin): origin is string => origin !== null);

  return listed;
}

/**
 * Whether a request's `Origin` may in. No `Origin` is not a refusal: it is how
 * every non-browser client asks. `host` is the request's own Host header.
 */
export function originAllowed(
  origin: string | null | undefined,
  host: string | null | undefined,
  allowed: readonly string[],
  isDev = process.env.NODE_ENV === "development",
): boolean {
  if (!origin) return true;

  let url: URL;

  try {
    url = new URL(origin);
  } catch {
    return false;
  }

  // An Origin header is a bare origin: scheme, host and port, nothing else.
  if (url.origin !== origin) return false;

  if (allowed.includes(origin)) return true;

  if (host && url.host.toLowerCase() === host.toLowerCase()) return true;

  return isDev && isLoopback(url.hostname);
}
