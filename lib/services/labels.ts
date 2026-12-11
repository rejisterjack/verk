import { z } from "zod";

import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/errors";
import { emitDomainEvent } from "@/lib/services/domain-events";

const labelSchema = z.object({
  name: z.string().min(1).max(40),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional(),
  group: z.string().max(40).nullable().optional(),
});

export async function listLabels(teamId: string) {
  return prisma.label.findMany({
    where: { teamId },
    orderBy: { name: "asc" },
  });
}

export async function createLabel(teamId: string, input: unknown) {
  const data = labelSchema.parse(input);

  return prisma.label.create({
    data: {
      teamId,
      name: data.name,
      color: data.color ?? "#0f766e",
      group: data.group,
    },
  });
}

export async function updateLabel(
  teamId: string,
  labelId: string,
  input: unknown,
) {
  const existing = await prisma.label.findFirst({
    where: { id: labelId, teamId },
  });

  if (!existing) throw new AuthError("Label not found", "NOT_FOUND", 404);
  const data = labelSchema.partial().parse(input);

  return prisma.label.update({
    where: { id: labelId },
    data,
  });
}

export async function deleteLabel(teamId: string, labelId: string) {
  const existing = await prisma.label.findFirst({
    where: { id: labelId, teamId },
  });

  if (!existing) throw new AuthError("Label not found", "NOT_FOUND", 404);
  await prisma.label.delete({ where: { id: labelId } });
}

export async function setIssueLabels(
  teamId: string,
  issueId: string,
  labelIds: string[],
  actorId?: string,
) {
  const issue = await prisma.issue.findFirst({
    where: { id: issueId, teamId },
    include: { labels: { include: { label: true } } },
  });

  if (!issue) throw new AuthError("Issue not found", "NOT_FOUND", 404);
  const before = issue.labels
    .map((row) => row.label.name)
    .sort()
    .join(", ");
  // Most saves leave labels alone (status, cycle, title...). Compare ids before
  // writing, so those saves cost one read here instead of a transaction, a
  // re-read and an empty "labeled" event that runs every handler.
  const currentIds = issue.labels.map((row) => row.labelId).sort();
  const nextIds = [...new Set(labelIds)].sort();

  if (
    currentIds.length === nextIds.length &&
    currentIds.every((id, index) => id === nextIds[index])
  ) {
    return issue;
  }

  await prisma.$transaction([
    prisma.issueLabel.deleteMany({ where: { issueId } }),
    ...(labelIds.length
      ? [
          prisma.issueLabel.createMany({
            data: labelIds.map((labelId) => ({ issueId, labelId })),
            skipDuplicates: true,
          }),
        ]
      : []),
  ]);

  const saved = await prisma.issue.findUnique({
    where: { id: issueId },
    include: { labels: { include: { label: true } } },
  });

  if (actorId && saved) {
    const after = saved.labels
      .map((row) => row.label.name)
      .sort()
      .join(", ");
    // Only labels that were not there before count as "added".
    const had = new Set(issue.labels.map((row) => row.labelId));
    const labelsAdded = [...new Set(labelIds)].filter((id) => !had.has(id));

    // The activity entry and the label automations both describe the stored event.
    await emitDomainEvent(
      {
        teamId,
        type: "issue.labeled",
        actorId,
        resourceType: "issue",
        resourceId: issueId,
        payload: { added: labelsAdded, before, after },
      },
      { bestEffort: true },
    );
  }

  return saved;
}
