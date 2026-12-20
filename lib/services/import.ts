import type { Estimate } from "@/lib/generated/prisma/client";

import { prisma } from "@/lib/db";
import { getWorkflow } from "@/lib/services/workflow";
import { defaultForType, TYPE_TO_STATUS, STATUS_TO_TYPE } from "@/lib/workflow";
import { enqueueJob } from "@/lib/services/jobs";
import { teamWorkspaceId } from "@/lib/services/effective-access";
import { normalizeScale, scaleValues } from "@/lib/estimate-points";
import { parseLinearCsv } from "@/lib/import/linear-csv";
import { parseIdentifier } from "@/lib/linear-urls";
import {
  createImportedIssue,
  createUnnumberedImport,
} from "@/lib/services/import-write";
import * as relationsService from "@/lib/services/relations";
import { teamKeyNames } from "@/lib/team-key";

/**
 * What a Linear API import carries that its CSV export does not: keyed by Linear identifier.
 * `issue` is what Linear recorded about the issue itself, so its number, creator and dates
 * survive the import (ADR 0022).
 */
export type ImportExtras = Record<
  string,
  {
    comments: {
      body: string;
      createdAt?: string;
      authorName?: string | null;
      authorEmail?: string | null;
    }[];
    relations: { type: string; relatedIdentifier: string }[];
    attachments?: {
      url: string;
      title?: string | null;
      subtitle?: string | null;
    }[];
    issue?: {
      createdAt?: string | null;
      updatedAt?: string | null;
      startedAt?: string | null;
      completedAt?: string | null;
      canceledAt?: string | null;
      /** The creation time only for an issue that sat in Linear's Triage state. */
      triageAt?: string | null;
      creatorEmail?: string | null;
    };
  }
>;

/** The link kind Verk shows for a URL; anything it does not recognise is a plain link. */
export function linkKind(url: string): "figma" | "sentry" | "github" | "link" {
  const host = (() => {
    try {
      return new URL(url).hostname;
    } catch {
      return "";
    }
  })();

  if (host.endsWith("figma.com")) return "figma";
  if (host.endsWith("sentry.io")) return "sentry";
  if (host.endsWith("github.com")) return "github";

  return "link";
}

/** Linear relation types onto Verk ones; "similar" is a suggestion, not a relation, and is skipped. */
export const RELATION_TYPE: Record<
  string,
  "BLOCKS" | "BLOCKED_BY" | "RELATED" | "DUPLICATE"
> = {
  blocks: "BLOCKS",
  blockedby: "BLOCKED_BY",
  related: "RELATED",
  duplicate: "DUPLICATE",
};

export async function importLinearCsv(
  teamId: string,
  userId: string,
  csvText: string,
  extras: ImportExtras = {},
) {
  const rows = parseLinearCsv(csvText);
  const members = await prisma.membership.findMany({
    where: { teamId },
    include: { user: { select: { id: true, email: true } } },
  });
  const byEmail = new Map(
    members.map((m) => [m.user.email.toLowerCase(), m.user.id]),
  );

  let created = 0;
  // Issues that kept the number the source gave them (ADR 0022).
  let preserved = 0;
  const errors: string[] = [];
  const labelIdsByName = new Map<string, string>();
  const projectIdsByName = new Map<string, string>();
  const cycleIdsByName = new Map<string, string | null>();
  // Verk issue ids by the Linear identifier in the file, to link parents once every row exists.
  const createdByIdentifier = new Map<string, string>();
  const parentLinks: {
    child: string;
    parentIdentifier: string;
    title: string;
  }[] = [];
  // An estimate off the team's scale is left empty and reported, never a failed row.
  const team = await prisma.team.findUnique({
    where: { id: teamId },
    select: {
      workspaceId: true,
      estimateScale: true,
      key: true,
      slug: true,
      keyAliases: { select: { key: true } },
    },
  });
  const workflow = rows.length ? await getWorkflow(teamId) : [];
  const allowedEstimates = scaleValues(normalizeScale(team?.estimateScale));
  // An identifier that carries one of this team's keys, current or former, keeps its number.
  const teamKeys = team?.slug
    ? teamKeyNames({
        key: team.key,
        slug: team.slug,
        keyAliases: team.keyAliases,
      }).map((name) => name.toUpperCase())
    : [];

  /** Cycles are matched by name or number text (case-insensitive); unknown ones are reported. */
  async function cycleIdFor(name: string) {
    const key = name.toLowerCase();

    if (cycleIdsByName.has(key)) return cycleIdsByName.get(key) ?? null;
    const cycle = await prisma.cycle.findFirst({
      where: {
        teamId,
        OR: [
          { name: { equals: name, mode: "insensitive" } },
          ...(/^\d{1,9}$/.test(name) ? [{ number: Number(name) }] : []),
        ],
      },
      select: { id: true },
    });

    cycleIdsByName.set(key, cycle?.id ?? null);

    return cycle?.id ?? null;
  }

  async function labelIdFor(name: string) {
    const key = name.toLowerCase();
    const cached = labelIdsByName.get(key);

    if (cached) return cached;
    const existing = await prisma.label.findFirst({
      where: { teamId, name: { equals: name, mode: "insensitive" } },
    });
    const label =
      existing ??
      (await prisma.label.create({
        data: { workspaceId: await teamWorkspaceId(teamId), teamId, name },
      }));

    labelIdsByName.set(key, label.id);

    return label.id;
  }

  async function projectIdFor(name: string) {
    const key = name.toLowerCase();
    const cached = projectIdsByName.get(key);

    if (cached) return cached;
    const existing = await prisma.project.findFirst({
      where: { teamId, name: { equals: name, mode: "insensitive" } },
    });
    const project =
      existing ?? (await prisma.project.create({ data: { teamId, name } }));

    projectIdsByName.set(key, project.id);

    return project.id;
  }

  for (const row of rows) {
    try {
      const identified = row.identifier
        ? parseIdentifier(row.identifier)
        : null;
      if (
        row.identifier &&
        (!identified || !teamKeys.includes(identified.key))
      ) {
        errors.push(
          `${row.identifier}: identifier does not match this team, skipped`,
        );
        continue;
      }
      if (
        identified &&
        (await prisma.issue.findUnique({
          where: { teamId_number: { teamId, number: identified.number } },
          select: { id: true },
        }))
      ) {
        errors.push(`${row.identifier}: number already in use, skipped`);
        continue;
      }
      const labelIds = row.labels?.length
        ? await Promise.all(row.labels.map((name) => labelIdFor(name)))
        : undefined;
      const projectId = row.projectName
        ? await projectIdFor(row.projectName)
        : undefined;
      let milestoneId: string | null = null;
      if (row.milestone && projectId) {
        const name = row.milestone.slice(0, 120);
        const found = await prisma.milestone.findFirst({
          where: { projectId, name: { equals: name, mode: "insensitive" } },
        });
        milestoneId = (
          found ??
          (await prisma.milestone.create({ data: { name, projectId } }))
        ).id;
      } else if (row.milestone)
        errors.push(`${row.title}: milestone has no project`);
      const cycleId = row.cycle ? await cycleIdFor(row.cycle) : null;
      const estimateOk =
        row.estimate === "NONE" || allowedEstimates.includes(row.estimate);

      if (row.cycle && !cycleId) {
        errors.push(
          `${row.title}: cycle "${row.cycle}" not found, left unscheduled`,
        );
      }
      if (!estimateOk) {
        errors.push(
          `${row.title}: estimate "${row.estimate}" is not on this team's scale, left empty`,
        );
      }
      const toDate = (value: string | null | undefined) =>
        value ? new Date(value) : null;
      const source = row.identifier ? extras[row.identifier]?.issue : undefined;
      const email = (source?.creatorEmail || row.creatorEmail)?.toLowerCase();
      const creatorId = email ? byEmail.get(email) : undefined;
      const name = row.stateName?.toLowerCase();
      const state =
        workflow.find((w) => w.name.toLowerCase() === name) ??
        defaultForType(workflow, STATUS_TO_TYPE[row.status]);
      if (name && name !== "triage" && state?.name.toLowerCase() !== name)
        errors.push(
          `${row.title}: mapped "${row.stateName}" to "${state?.name ?? row.status}"`,
        );
      const createdAt = toDate(source?.createdAt ?? row.createdAt);
      const fields = {
        milestoneId,
        workflowStatusId: state?.id ?? null,
        creatorId: creatorId ?? userId,
        externalCreator: !creatorId && email ? email : null,
        createdAt,
        updatedAt: toDate(source?.updatedAt ?? row.updatedAt),
        startedAt: toDate(source?.startedAt ?? row.startedAt),
        completedAt: toDate(source?.completedAt ?? row.completedAt),
        canceledAt: toDate(source?.canceledAt ?? row.canceledAt),
        archivedAt: toDate(row.archivedAt),
        triageAt:
          source?.triageAt !== undefined
            ? toDate(source.triageAt)
            : name === "triage"
              ? (createdAt ?? new Date())
              : null,
        title: row.title,
        description: row.description,
        status: state ? TYPE_TO_STATUS[state.type] : row.status,
        priority: row.priority,
        ...(estimateOk && row.estimate !== "NONE"
          ? { estimate: row.estimate as Estimate }
          : {}),
        ...(row.dueDate ? { dueDate: new Date(row.dueDate) } : {}),
        assigneeId: row.assigneeEmail
          ? (byEmail.get(row.assigneeEmail) ?? null)
          : null,
        ...(labelIds ? { labelIds: [...new Set(labelIds)] } : {}),
        ...(projectId ? { projectId } : {}),
        ...(cycleId ? { cycleId } : {}),
      };
      const issue = identified
        ? await createImportedIssue(teamId, {
            ...fields,
            number: identified.number,
            ...(team?.workspaceId && row.identifier
              ? {
                  source: {
                    workspaceId: team.workspaceId,
                    source: "linear-csv",
                    identifier: row.identifier,
                  },
                }
              : {}),
          })
        : await createUnnumberedImport(teamId, fields);
      if (identified) preserved++;
      created++;
      if (row.identifier) createdByIdentifier.set(row.identifier, issue.id);
      if (row.parentIdentifier) {
        parentLinks.push({
          child: issue.id,
          parentIdentifier: row.parentIdentifier,
          title: row.title,
        });
      }
    } catch (e) {
      errors.push(`${row.title}: ${e instanceof Error ? e.message : "failed"}`);
    }
  }

  // Parents are linked last: a child can come before its parent in the file.
  if (parentLinks.length) {
    const { assertValidParent } = await import("@/lib/services/sub-issues");

    for (const link of parentLinks) {
      const parent = createdByIdentifier.get(link.parentIdentifier);

      if (!parent) {
        errors.push(
          `${link.title}: parent ${link.parentIdentifier} is not in this file, left as a top-level issue`,
        );
        continue;
      }
      try {
        await assertValidParent(teamId, link.child, parent);
        const row = await prisma.issue.findFirstOrThrow({
          where: { id: link.child, teamId },
          select: { updatedAt: true, revision: true },
        });
        await prisma.issue.update({
          where: { id: link.child, teamId, revision: row.revision },
          data: { parentId: parent, updatedAt: row.updatedAt },
        });
      } catch (e) {
        errors.push(
          `${link.title}: could not link parent ${link.parentIdentifier} (${e instanceof Error ? e.message : "failed"})`,
        );
      }
    }
  }

  let comments = 0;
  let relations = 0;
  let attachments = 0;
  // Linear's "similar" suggestions, which are not relations and are not kept.
  let similar = 0;

  for (const [identifier, extra] of Object.entries(extras)) {
    const issueId = createdByIdentifier.get(identifier);

    if (!issueId) continue;
    for (const comment of extra.comments) {
      try {
        const author = comment.authorEmail
          ? byEmail.get(comment.authorEmail.toLowerCase())
          : undefined;
        await prisma.comment.create({
          data: {
            issueId,
            authorId: author ?? userId,
            sourceAuthorName: author
              ? null
              : comment.authorName?.trim() || "Unknown",
            body: comment.body,
            createdAt: comment.createdAt
              ? new Date(comment.createdAt)
              : undefined,
            updatedAt: comment.createdAt
              ? new Date(comment.createdAt)
              : undefined,
          },
        });
        comments++;
      } catch (e) {
        errors.push(
          `${identifier}: comment skipped (${e instanceof Error ? e.message : "failed"})`,
        );
      }
    }
    // Links are written as they are in Linear: no fetch per URL, Linear's own title is kept.
    for (const attachment of extra.attachments ?? []) {
      try {
        if (!/^https?:\/\//i.test(attachment.url))
          throw new Error("Unsupported URL");
        await prisma.issueLink.create({
          data: {
            issueId,
            kind: linkKind(attachment.url),
            url: attachment.url,
            title: (attachment.title ?? "").slice(0, 180),
            description: (attachment.subtitle ?? "").slice(0, 280),
          },
        });
        attachments++;
      } catch (e) {
        errors.push(
          `${identifier}: link ${attachment.url} skipped (${e instanceof Error ? e.message : "failed"})`,
        );
      }
    }
    for (const relation of extra.relations) {
      const type = RELATION_TYPE[relation.type.toLowerCase()];
      const target = createdByIdentifier.get(relation.relatedIdentifier);

      if (!type) {
        if (relation.type.toLowerCase() === "similar") similar++;
        else {
          errors.push(
            `${identifier}: relation "${relation.type}" to ${relation.relatedIdentifier} has no equivalent, skipped`,
          );
        }
        continue;
      }
      if (!target) continue;
      try {
        await relationsService.addRelation(
          teamId,
          issueId,
          { toIssueId: target, type },
          userId,
          undefined,
          { replay: true },
        );
        relations++;
      } catch (e) {
        errors.push(
          `${identifier}: relation to ${relation.relatedIdentifier} skipped (${e instanceof Error ? e.message : "failed"})`,
        );
      }
    }
  }

  if (created)
    await enqueueJob({
      kind: "search.reindex_team",
      teamId,
      payload: { teamId },
    });
  return {
    created,
    total: rows.length,
    errors,
    comments,
    relations,
    attachments,
    preserved,
    similar,
  };
}
