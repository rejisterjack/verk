import type { Role } from "@/lib/generated/prisma/client";
import type { PolicyPrincipal } from "@/lib/services/knowledge-policy";

import { assertRole } from "@/lib/roles";
import { AuthError } from "@/lib/errors";

export type McpContext = {
  teamId: string;
  userId: string;
  /** The API key's effective role: its own role capped by its creator's team role. */
  role: Role;
  /** Present when authenticated with a workspace service-account credential. */
  serviceAccount?: {
    id: string;
    scopes: string[];
    allowedSpaceIds: string[];
    allowedTeamIds: string[];
  };
  /** The team's workspace, when known — workspace-scoped tools resolve it lazily otherwise. */
  workspaceId?: string;
  /**
   * Set by the standards layer when a write tool finished without an error, so
   * the route can queue a job-queue drain for this request alone instead of
   * after every call, reads included.
   */
  wrote?: boolean;
};

/**
 * The policy principal for every knowledge/context surface. A service-account
 * credential acts as ITS OWN principal — scope ceiling plus space allowlist —
 * never as its creator: otherwise `knowledge:read` accounts could read anything
 * their creator can, and space allowlists would be advisory.
 */
export function knowledgePrincipal(ctx: McpContext): PolicyPrincipal {
  if (ctx.serviceAccount) {
    return {
      type: "serviceAccount",
      serviceAccountId: ctx.serviceAccount.id,
      scopes: ctx.serviceAccount.scopes,
      allowedSpaceIds: ctx.serviceAccount.allowedSpaceIds,
    };
  }

  return { type: "user", userId: ctx.userId };
}

/**
 * Every write tool calls this first. GUEST keys are read-only. Service accounts
 * must ALSO hold at least one of the tool's required scopes — the role alone is
 * never enough, so a `knowledge:read`-only account can never touch issue writes.
 */
export function requireWrite(
  ctx: McpContext,
  min: Role = "MEMBER",
  scopes?: readonly string[],
) {
  assertRole(ctx.role, min);

  if (
    ctx.serviceAccount &&
    scopes &&
    !scopes.some((scope) => ctx.serviceAccount!.scopes.includes(scope))
  ) {
    throw new AuthError(
      `This tool needs one of the scopes: ${scopes.join(", ")}`,
      "FORBIDDEN",
      403,
    );
  }
}
