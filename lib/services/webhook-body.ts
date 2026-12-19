import { prisma } from "@/lib/db";
import {
  estimateValue,
  priorityLabel,
  priorityValue,
  stateType,
} from "@/lib/priority";
import { formatIssueKey, resolveTeamKey } from "@/lib/team-key";
import {
  buildLinearEnvelope,
  linearData,
  linearEvent,
} from "@/lib/webhook-envelope";

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * A function that builds the Linear-shaped body for one webhook (each hook gets its own
 * `webhookId`), or `null` when Linear has no equivalent for `event`, so the caller sends the
 * Verk body instead. The team and workspace are read once for all hooks of a dispatch.
 */
export async function linearBody(
  teamId: string,
  event: string,
  payload: unknown,
  updatedFrom: Record<string, unknown> | null = null,
  actorId?: string | null,
): Promise<((webhookId: string) => string) | null> {
  if (!linearEvent(event)) return null;
  const team = await prisma.team.findUnique({
    where: { id: teamId },
    select: {
      slug: true,
      key: true,
      workspaceId: true,
      workspace: { select: { slug: true } },
    },
  });

  if (!team) return null;
  const origin = (process.env.AUTH_URL ?? "").replace(/\/$/, "");
  const issue =
    event.startsWith("issue.") && isObject(payload) ? payload : null;
  const number = typeof issue?.number === "number" ? issue.number : null;
  const identifier =
    number !== null ? formatIssueKey(resolveTeamKey(team), number) : null;
  const url =
    identifier && origin && team.workspace
      ? `${origin}/${team.workspace.slug}/issue/${identifier}`
      : null;
  const data = issue
    ? linearData(
        issue,
        {
          priorityValue: priorityValue(issue.priority as string | undefined),
          priorityLabel: priorityLabel(issue.priority as string | undefined),
          estimateValue: estimateValue(issue.estimate as string | undefined),
          stateType: stateType(issue.status as string | undefined),
        },
        identifier,
      )
    : payload;
  const actor = actorId
    ? await prisma.user.findUnique({
        where: { id: actorId },
        select: { id: true, name: true, email: true },
      })
    : null;
  const now = new Date();

  return (webhookId) =>
    JSON.stringify(
      buildLinearEnvelope({
        event,
        data,
        url,
        organizationId: team.workspaceId,
        webhookId,
        actor: actor ? { ...actor, type: "user" } : null,
        now,
        ...(updatedFrom ? { updatedFrom } : {}),
      }),
    );
}
