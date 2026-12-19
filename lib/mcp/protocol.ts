/**
 * Protocol constants for the MCP endpoint: the versions it speaks, the `_meta`
 * keys the modern revision reserves, its error codes and its caching hints.
 * Constants and predicates only — nothing here reads a request or the database,
 * and nothing here imports the SDK, so the lightweight discovery routes can
 * import this file without paying for the SDK's schemas.
 *
 * One endpoint serves two eras (ADR 0012):
 *
 * - **Legacy** (2025-11-25 and earlier): an `initialize` handshake, then
 *   requests that name their version in the `MCP-Protocol-Version` header.
 *   Served by the official SDK's Streamable HTTP transport.
 * - **Modern** (2026-07-28): no handshake. Every request carries its protocol
 *   version and the client's capabilities in `_meta`; every result carries
 *   `resultType`. Served by lib/mcp/modern.ts, because the SDK (1.32.2, the
 *   latest published) does not implement this revision.
 */

/** The newest revision this endpoint serves, and the only modern one. */
export const MODERN_PROTOCOL_VERSION = "2026-07-28";

/**
 * The versions the legacy path answers `initialize` with. The SDK's own list,
 * copied so this file stays import-free; tests/unit/mcp-protocol.test.ts fails
 * if the two ever disagree.
 */
export const LEGACY_PROTOCOL_VERSIONS: readonly string[] = [
  "2025-11-25",
  "2025-06-18",
  "2025-03-26",
  "2024-11-05",
  "2024-10-07",
];

/** Every version this endpoint serves, newest first. */
export function supportedVersions(): string[] {
  return [MODERN_PROTOCOL_VERSION, ...LEGACY_PROTOCOL_VERSIONS];
}

/** A revision date at or after the modern one: the era that needs no handshake. */
export function isModernVersion(version: unknown): boolean {
  return (
    typeof version === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(version) &&
    version >= MODERN_PROTOCOL_VERSION
  );
}

/** How the server names itself in `initialize` and in every modern result. */
export const SERVER_INFO = { name: "verk", version: "0.1.0" } as const;

/** The parts of the surface a connection can be offered, by `?tools=`. */
export const TOOLSET_NAMES = [
  "all",
  "issues",
  "agent",
  "planning",
  "knowledge",
  "admin",
  "core",
  "linear",
  "readonly",
] as const;

export type ToolsetName = (typeof TOOLSET_NAMES)[number];

/** The `_meta` keys the protocol reserves (revision 2026-07-28). */
export const META = {
  protocolVersion: "io.modelcontextprotocol/protocolVersion",
  clientInfo: "io.modelcontextprotocol/clientInfo",
  clientCapabilities: "io.modelcontextprotocol/clientCapabilities",
  serverInfo: "io.modelcontextprotocol/serverInfo",
  logLevel: "io.modelcontextprotocol/logLevel",
} as const;

/** Error codes the modern revision defines, with the JSON-RPC standards. */
export const ERROR_CODE = {
  INVALID_REQUEST: -32600,
  METHOD_NOT_FOUND: -32601,
  INVALID_PARAMS: -32602,
  INTERNAL_ERROR: -32603,
  /** A mirrored HTTP header is missing or disagrees with the body. */
  HEADER_MISMATCH: -32020,
  /** The request needs a client capability the client did not declare. */
  MISSING_CLIENT_CAPABILITY: -32021,
  /** The requested protocol version is not served here. */
  UNSUPPORTED_PROTOCOL_VERSION: -32022,
} as const;

/**
 * Caching hints (revision 2026-07-28). Tool, prompt and resource lists change
 * only when a deployment does, so an hour is safe and saves a client from
 * re-fetching 70 KB. A resource read is live data: stale at once, and private
 * because what it holds depends on who is asking.
 */
export const CACHE = {
  LIST_TTL_MS: 60 * 60 * 1000,
  READ_TTL_MS: 0,
} as const;

/** How long a bulk tool call may run before the platform cuts it off. */
export const MCP_MAX_DURATION_SECONDS = 60;
