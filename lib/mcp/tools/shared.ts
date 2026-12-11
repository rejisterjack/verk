import type { McpContext } from "@/lib/mcp/context";

/** A tool's result: its data as JSON in one text part. The standards layer minifies it on the way out. */
export function json(value: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }],
  };
}

/** A reported failure. The standards layer adds the code envelope. */
export function failureResult(error: unknown) {
  return {
    isError: true,
    content: [
      {
        type: "text" as const,
        text: error instanceof Error ? error.message : "Request failed",
      },
    ],
  };
}

/** The team's workspace, looked up when the context does not carry it. */
export async function resolveWorkspaceId(
  ctx: McpContext,
): Promise<string | null> {
  if (ctx.workspaceId) return ctx.workspaceId;

  return (
    (
      await (
        await import("@/lib/db")
      ).prisma.team.findUnique({
        where: { id: ctx.teamId },
        select: { workspaceId: true },
      })
    )?.workspaceId ?? null
  );
}
