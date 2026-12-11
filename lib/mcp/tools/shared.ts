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

/**
 * A refusal with more to say than its message: the error envelope, then the
 * details an agent needs to decide what to do next.
 */
export function refusal(
  code: string,
  message: string,
  details: Record<string, unknown> = {},
) {
  return {
    isError: true,
    content: [
      {
        type: "text" as const,
        text: JSON.stringify({
          error: { code, message, retryable: false },
          ...details,
        }),
      },
    ],
  };
}

/** The row moved on since the agent read it. Nothing was written. */
export function revisionConflict(
  expected: number,
  issue: { revision: number },
) {
  return refusal(
    "REVISION_CONFLICT",
    `The issue is at revision ${issue.revision}, not ${expected}: it changed since you read it. Read it again, then retry with its current revision`,
    {
      conflict: {
        expectedRevision: expected,
        currentRevision: issue.revision,
        issue,
      },
    },
  );
}

/** A value as a change list shows it: dates in ISO form, long text cut short. */
export function brief(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string" && value.length > 200) {
    return `${value.slice(0, 200)}…`;
  }

  return value;
}

/** What differs between two versions of a row, for the fields asked about. */
export function changesBetween(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  fields: string[],
) {
  const changes: Array<{ field: string; from: unknown; to: unknown }> = [];

  for (const field of fields) {
    const from = brief(before[field]);
    const to = brief(after[field]);

    if (JSON.stringify(from) !== JSON.stringify(to)) {
      changes.push({ field, from, to });
    }
  }

  return changes;
}
