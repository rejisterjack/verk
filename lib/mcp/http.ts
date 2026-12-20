import type { NextRequest } from "next/server";
import type { McpContext } from "@/lib/mcp/context";

import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { after as nextAfter } from "next/server";

import { handleModern, isModernMessage } from "@/lib/mcp/modern";
import { allowedOrigins, originAllowed } from "@/lib/mcp/origin";
import { requestOrigin, wwwAuthenticate } from "@/lib/mcp/oauth-metadata";
import {
  createVerkMcpServer,
  registryOf,
  surfaceKey,
  toolsetFromQuery,
  type Toolset,
} from "@/lib/mcp/server";
import { DEFAULT_SCOPE } from "@/lib/oauth";
import {
  mcpLimits,
  mcpTooManyRequests,
  rateLimitShared,
} from "@/lib/rate-limit";
import {
  REQUEST_ID_HEADER,
  newRequestId,
  runWithContext,
  sanitizeRequestId,
} from "@/lib/request-context";
import { resolveApiKey } from "@/lib/services/api-keys";
import { rememberCredential } from "@/lib/services/effective-access";
import { lowerRole } from "@/lib/roles";

/**
 * One request to the MCP endpoint, for all three routes: `/api/mcp` with a team
 * key, `/api/mcp/teams/{teamId}` with a team key or a service account, and
 * `/api/mcp/readonly`, which is either of those offering only the tools that
 * change nothing. An OAuth access token is a team key, so it rides all three.
 *
 * In order: the Origin check the transport asks for, the `?tools=` toolset, two
 * request budgets (an address's, to stop a flood; the caller's, which is the
 * budget an agent works within), then the server for this caller. The address
 * check and the credential lookup run together, so neither waits for the other,
 * and the server is built while the caller's budget is still being counted.
 *
 * Then the era. A request that opens with `initialize` is legacy and goes
 * through the SDK's transport, as before. A request that names the modern
 * revision (2026-07-28) goes to lib/mcp/modern.ts. Both serve the same
 * registered tools. Afterwards, only a request that wrote something queues a
 * drain of the job queue: reads, lists and handshakes do not.
 */

export type McpRouteOptions = {
  /** The team in the path, for the team-scoped route. */
  teamId?: string;
  /** The read-only endpoint: only the tools that change nothing, whatever the caller's scope. */
  readonly?: boolean;
  /** Schedules work after the response. Tests pass a stub: `after()` needs a request scope. */
  after?: (task: () => Promise<void>) => void;
};

type Authenticated = { keyId: string; ctx: McpContext };

function json(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): Response {
  return Response.json(body, { status, headers });
}

function stamped(response: Response, requestId: string): Response {
  response.headers.set(REQUEST_ID_HEADER, requestId);

  return response;
}

/** The read-only endpoint serves one cut: `?tools=` may name it or be left off, nothing else. */
function readonlyToolset(
  value: string | null,
): { toolset: Toolset } | { error: string } {
  return value === null || value === "" || value === "readonly"
    ? { toolset: "readonly" }
    : { error: "The read-only endpoint serves the readonly toolset only" };
}

export async function handleMcpRequest(
  request: NextRequest,
  options: McpRouteOptions = {},
): Promise<Response> {
  const requestId =
    sanitizeRequestId(request.headers.get(REQUEST_ID_HEADER)) ?? newRequestId();

  return runWithContext({ requestId }, () =>
    serve(request, options, requestId),
  );
}

async function serve(
  request: NextRequest,
  options: McpRouteOptions,
  requestId: string,
): Promise<Response> {
  const origin = requestOrigin(request);

  // Sessions were never used here, so GET and DELETE were never this endpoint's.
  if (request.method !== "POST") {
    return stamped(
      json(
        405,
        {
          jsonrpc: "2.0",
          id: null,
          error: {
            code: -32600,
            message: "Method Not Allowed: the MCP endpoint accepts POST only",
          },
        },
        { Allow: "POST" },
      ),
      requestId,
    );
  }

  if (
    !originAllowed(
      request.headers.get("origin"),
      request.headers.get("host"),
      allowedOrigins(),
    )
  ) {
    return stamped(
      json(403, { error: "Origin not allowed", code: "FORBIDDEN" }),
      requestId,
    );
  }

  // On the read-only endpoint the cut is fixed: `?tools=` may only name it.
  const toolset = options.readonly
    ? readonlyToolset(new URL(request.url).searchParams.get("tools"))
    : toolsetFromQuery(new URL(request.url).searchParams.get("tools"));

  if ("error" in toolset) {
    return stamped(
      json(400, { error: toolset.error, code: "BAD_REQUEST" }),
      requestId,
    );
  }

  const limits = mcpLimits();
  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  const header = request.headers.get("authorization");
  // What the challenge offers, and so what a client asks for: both scopes, or
  // `read` alone on the read-only endpoint.
  const scope = options.readonly ? "read" : DEFAULT_SCOPE;

  if (!header?.startsWith("Bearer ")) {
    return stamped(
      json(
        401,
        { error: "Missing Bearer credential", code: "UNAUTHORIZED" },
        { "WWW-Authenticate": wwwAuthenticate(origin, { scope }) },
      ),
      requestId,
    );
  }

  const [address, principal] = await Promise.all([
    rateLimitShared(`mcp:ip:${ip}`, limits.perIp),
    authenticate(
      header.slice("Bearer ".length).trim(),
      options.teamId,
      origin,
      scope,
    ),
  ]);

  if (!address.ok) return stamped(mcpTooManyRequests("address"), requestId);

  if ("response" in principal) return stamped(principal.response, requestId);

  const budget = rateLimitShared(`mcp:key:${principal.keyId}`, limits.perKey);
  const selected: Toolset = toolset.toolset;
  const server = createVerkMcpServer(principal.ctx, { toolset: selected });

  if (!(await budget).ok) return stamped(mcpTooManyRequests("key"), requestId);

  // The body is read once from a clone, so the SDK's transport can still read
  // the request itself. A body that is not JSON is left to the SDK to refuse.
  let message: unknown;

  try {
    message = await request.clone().json();
  } catch {
    message = undefined;
  }

  let response: Response;

  if (isModernMessage(message, request.headers)) {
    const reply = await handleModern({
      message,
      headers: request.headers,
      registry: registryOf(server),
      listKey: surfaceKey(selected),
    });

    response = new Response(reply.body, {
      status: reply.status,
      headers:
        reply.body === null ? {} : { "Content-Type": "application/json" },
    });
  } else {
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });

    await server.connect(transport);
    response = await transport.handleRequest(request);
  }

  response.headers.set(REQUEST_ID_HEADER, requestId);

  if (principal.ctx.wrote) drain(options, requestId);

  return response;
}

/**
 * The bearer credential as the principal it stands for: a team key (either
 * route), or a service account (the team route only), held to its team
 * allow-list, live expiry and revocation, and scope ceiling.
 */
async function authenticate(
  token: string,
  teamId: string | undefined,
  origin: string,
  scope: string,
): Promise<Authenticated | { response: Response }> {
  const invalid = (description: string) => ({
    "WWW-Authenticate": wwwAuthenticate(origin, {
      scope,
      error: "invalid_token",
      description,
    }),
  });
  const insufficient = (description: string) => ({
    "WWW-Authenticate": wwwAuthenticate(origin, {
      scope,
      error: "insufficient_scope",
      description,
    }),
  });

  if (token.startsWith("vksa_")) {
    if (teamId === undefined) {
      return {
        response: json(
          401,
          {
            error:
              "A service-account credential is used with /api/mcp/teams/{teamId}",
            code: "UNAUTHORIZED",
          },
          { "WWW-Authenticate": wwwAuthenticate(origin, { scope }) },
        ),
      };
    }

    const { prisma } = await import("@/lib/db");
    const { sha256 } = await import("@/lib/utils");
    const account = await prisma.serviceAccount.findUnique({
      where: { tokenHash: await sha256(token) },
    });

    if (
      !account ||
      account.revokedAt ||
      (account.expiresAt && account.expiresAt <= new Date())
    ) {
      return {
        response: json(
          401,
          { error: "Invalid service account", code: "UNAUTHORIZED" },
          invalid(
            "The service-account credential is unknown, revoked or expired",
          ),
        ),
      };
    }

    if (
      account.allowedTeamIds.length > 0 &&
      !account.allowedTeamIds.includes(teamId)
    ) {
      return {
        response: json(
          403,
          { error: "Team is outside this service account", code: "FORBIDDEN" },
          insufficient("This team is outside the service account's allow-list"),
        ),
      };
    }

    if (!account.scopes.some((scope) => scope !== "proposals:read")) {
      return {
        response: json(
          403,
          {
            error: "Service account has no actionable scopes",
            code: "FORBIDDEN",
          },
          insufficient(
            "The account holds only proposals:read, which no tool acts on",
          ),
        ),
      };
    }

    const team = await prisma.team.findUnique({
      where: { id: teamId },
      select: { workspaceId: true },
    });

    // A service account belongs to one workspace. An empty team allow-list means
    // "any team", never "any workspace's team": without this comparison an
    // account could reach a team it was never created for. A team that does not
    // exist and a team in another workspace get the same answer, so the response
    // does not tell a caller which team ids exist elsewhere.
    if (!team || team.workspaceId !== account.workspaceId) {
      return {
        response: json(
          401,
          { error: "Invalid credential for this team", code: "UNAUTHORIZED" },
          invalid("There is no such team"),
        ),
      };
    }

    // The account stands only while its creator does: an active member of this team. It never
    // acts above the creator's role here, and below it is its own principal, never the creator.
    const creator = await prisma.membership.findUnique({
      where: { userId_teamId: { userId: account.createdById, teamId } },
      include: { user: { select: { disabled: true } } },
    });

    if (!creator || creator.user.disabled) {
      return {
        response: json(
          401,
          { error: "Invalid service account", code: "UNAUTHORIZED" },
          invalid(
            "The account's creator is no longer an active member of this team",
          ),
        ),
      };
    }
    const role = lowerRole(account.role, creator.role);

    // The last-used mark is written before the response, not left floating:
    // a serverless instance does not outlive the request. Only a credential that
    // got this far is marked as used.
    await prisma.serviceAccount.update({
      where: { id: account.id },
      data: { lastUsedAt: new Date() },
    });
    rememberCredential({
      userId: account.createdById,
      roleCap: role,
      serviceAccountId: account.id,
    });

    return {
      keyId: account.id,
      ctx: {
        teamId,
        userId: account.createdById,
        role,
        workspaceId: team.workspaceId,
        serviceAccount: {
          id: account.id,
          scopes: account.scopes,
          allowedSpaceIds: account.allowedSpaceIds,
          allowedTeamIds: account.allowedTeamIds,
        },
      },
    };
  }

  const apiKey = await resolveApiKey(token);

  if (!apiKey || (teamId !== undefined && apiKey.teamId !== teamId)) {
    return {
      response: json(
        401,
        {
          error:
            teamId === undefined
              ? "Invalid API key"
              : "Invalid API key for this team",
          code: "UNAUTHORIZED",
        },
        invalid(
          "The credential is unknown, revoked, expired, or not for this team",
        ),
      ),
    };
  }

  rememberCredential({
    userId: apiKey.createdById,
    roleCap: apiKey.effectiveRole,
    teamIds: [apiKey.teamId],
  });

  return {
    keyId: apiKey.id,
    ctx: {
      teamId: apiKey.teamId,
      userId: apiKey.createdById,
      role: apiKey.effectiveRole,
    },
  };
}

/** The fast path for queued work, as proxy.ts runs it for the REST routes. */
function drain(options: McpRouteOptions, requestId: string) {
  const schedule = options.after ?? nextAfter;

  schedule(async () => {
    try {
      const { runDueJobs } = await import("@/lib/services/jobs");

      await runWithContext({ requestId }, () =>
        runDueJobs({ maxJobs: 10, budgetMs: 3_000, quietWhenIdle: true }),
      );
    } catch {
      // The daily cron still drains the queue; this is only the fast path.
    }
  });
}
