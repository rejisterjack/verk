import { storedMediaMatches } from "@/lib/import/stored-media";
import { rememberInventory } from "@/lib/services/import-inventory";
import type {
  LinearProjectNode,
} from "@/lib/import/linear-pages";
import type {
  ProjectStateKind,
  ProjectStatus,
} from "@/lib/generated/prisma/client";

import { createHash, randomBytes } from "node:crypto";

import { nextLinearCursor } from "@/lib/import/linear-cursor";
import {
  crosswalkKey,
  crosswalkEntries,
  rememberCrosswalk,
  crosswalkTarget,
} from "@/lib/import/crosswalk";
import {
  fetchLinearFile,
  isLinearFile,
  linearFileName,
} from "@/lib/import/linear-files";
import { putObject, objectStorageConfigured } from "@/lib/object-storage";
import { assetMarkdownPath } from "@/lib/services/knowledge-assets";
import { prisma } from "@/lib/db";
import {
  fetchLinearCycles,
  fetchLinearLabels,
  fetchLinearProjectStatuses,
  fetchLinearProjects,
  fetchLinearTeamMembers,
} from "@/lib/import/linear-pages";
import {
  bringInlineMedia,
  inlineMedia,
  type MediaReport,
} from "@/lib/import/inline-media";
import { linearColor } from "@/lib/services/import-states";
import { createInvite } from "@/lib/services/members";
import { teamWorkspaceId } from "@/lib/services/effective-access";
import { isValidColor } from "@/lib/workflow";
import {
  isProjectStateType,
  STATE_CATEGORY,
  STATE_COLORS,
} from "@/lib/project-states";

/**
 * The object stages of a Linear import (ADR 0022, work package 1.4): labels, cycles, projects
 * with their milestones, documents and initiative, and the team's members. Everything is written
 * directly, because the services announce what they create and an import must not: the run
 * raises one event when it completes. Every source record is mapped to the row it became, so a
 * re-run finds it and never creates it twice.
 */

// The document URL parser expects a c-prefixed alphanumeric id. Both IDs are
// needed before the transaction to build the authenticated Markdown reference.
const documentKey = () => "c" + randomBytes(12).toString("hex");

const date = (value: string | null | undefined) =>
  value ? new Date(value) : null;

const text = (value: string | null | undefined, max: number) =>
  (value ?? "").slice(0, max);

function changed(row: object, data: object) {
  return Object.entries(data).some(([key, value]) => {
    const current = Reflect.get(row, key);
    return (
      value !== undefined &&
      (value instanceof Date
        ? current?.getTime() !== value.getTime()
        : current !== value)
    );
  });
}

/** A source record and the row it became. */
export async function mapRecord(
  runId: string,
  sourceId: string,
  targetType: string,
  targetId: string,
) {
  await prisma.importMapping.upsert({
    where: { runId_sourceId: { runId, sourceId } },
    create: { runId, sourceId, targetType, targetId },
    update: { targetId },
  });
}

/**
 * The row a source record became: in this run first, else in an earlier run of the same team
 * (a re-run after an interrupted one), else `null`.
 */
export async function mappedId(input: {
  teamId: string;
  runId: string;
  sourceId: string | null | undefined;
  targetType: string;
}): Promise<string | null> {
  if (!input.sourceId) return null;
  const row = await prisma.importMapping.findFirst({
    where: {
      sourceId: input.sourceId,
      targetType: input.targetType,
      OR: [{ runId: input.runId }, { run: { teamId: input.teamId } }],
    },
    select: { targetId: true },
    orderBy: { createdAt: "desc" },
  });

  return row?.targetId ?? null;
}

export async function importLinearLabels(
  teamId: string,
  apiKey: string,
  teamKey: string,
  runId: string,
  scope?: { workspaceId: string | null; source: string },
): Promise<{ created: number; updated: number }> {
  const labels = await fetchLinearLabels(apiKey, teamKey);
  await rememberInventory(runId, "label", labels);
  const workspaceId = await teamWorkspaceId(teamId);
  // The team's own labels and the workspace's shared ones, by lower-cased name.
  const existing = await prisma.label.findMany({
    where: { OR: [{ teamId }, { workspaceId, teamId: null }] },
  });
  const byName = new Map(
    existing.map((label) => [label.name.toLowerCase(), label] as const),
  );
  let created = 0;
  let updated = 0;

  for (const label of labels) {
    const name = text(label.name, 40).trim();

    if (!name) continue;
    const key = name.toLowerCase();

    const isGroup = !!label.isGroup;
    const retiredAt = label.archivedAt ? new Date(label.archivedAt) : null;
    const color = linearColor(label.color, "#0f766e") ?? "#0f766e";
    const group = text(label.parent?.name, 40).trim() || null;
    const sourceKey = scope ? crosswalkKey(scope, "label", label.id) : null;
    const mapped = await crosswalkTarget(sourceKey);
    let row = mapped
      ? existing.find((item) => item.id === mapped)
      : byName.get(key);
    if (mapped && !row)
      throw new Error(`Label "${name}" is mapped to another team`);

    if (!row) {
      row = await prisma.label.create({
        data: { workspaceId, teamId, name, color, group, isGroup, retiredAt },
      });
      created++;
    } else if (row.teamId !== teamId) {
      // A workspace label the source matches by name is used as it is, never rewritten by a team.
    } else if (row.isGroup !== isGroup) {
      throw new Error(
        "An existing label and group use the same name. Rename one before importing " +
          name,
      );
    } else if (
      row.retiredAt?.getTime() !== retiredAt?.getTime() ||
      row.name !== name ||
      row.color !== color ||
      (row.group ?? null) !== group
    ) {
      row = await prisma.label.update({
        where: { id: row.id },
        data: { name, color, group, retiredAt },
      });
      updated++;
    }
    byName.set(key, row);
    await mapRecord(runId, label.id, "label", row.id);
    await rememberCrosswalk(sourceKey, row.id);
  }

  return { created, updated };
}

export async function importLinearCycles(
  teamId: string,
  apiKey: string,
  teamKey: string,
  runId: string,
  scope?: { workspaceId: string | null; source: string },
  enabled?: boolean | null,
): Promise<{ created: number }> {
  const cycles = await fetchLinearCycles(apiKey, teamKey);
  await rememberInventory(runId, "cycle", cycles);
  const existing = await prisma.cycle.findMany({ where: { teamId } });
  const byNumber = new Map(
    existing
      .filter((cycle) => cycle.number != null)
      .map((cycle) => [cycle.number as number, cycle] as const),
  );
  const byName = new Map(
    existing.map((cycle) => [cycle.name.toLowerCase(), cycle] as const),
  );
  let hasActive = existing.some((cycle) => cycle.isActive);
  let created = 0;

  for (const cycle of cycles) {
    const name = text(cycle.name, 100).trim() || `Cycle ${cycle.number}`;
    const sourceKey = scope ? crosswalkKey(scope, "cycle", cycle.id) : null;
    const mapped = await crosswalkTarget(sourceKey);
    if (mapped && !existing.some((item) => item.id === mapped))
      throw new Error(`Cycle "${name}" is mapped to another team`);
    let row =
      existing.find((item) => item.id === mapped) ??
      byNumber.get(cycle.number) ??
      byName.get(name.toLowerCase()) ??
      null;

    if (!row) {
      row = await prisma.cycle.create({
        data: {
          teamId,
          name,
          number: cycle.number,
          startDate: new Date(cycle.startsAt),
          endDate: new Date(cycle.endsAt),
          completedAt: date(cycle.completedAt),
          // Linear's active cycle, and only where the team has none.
          archivedAt: date(cycle.archivedAt),
          isActive: !cycle.archivedAt && !hasActive && Boolean(cycle.isActive),
        },
      });
      created++;
    } else if (
      row.number == null ||
      row.completedAt === null ||
      mapped ||
      cycle.archivedAt
    ) {
      const values = {
        number: row.number ?? cycle.number,
        completedAt: date(cycle.completedAt),
        archivedAt: date(cycle.archivedAt),
        ...(cycle.archivedAt ? { isActive: false } : {}),
        ...(mapped
          ? {
              name,
              startDate: new Date(cycle.startsAt),
              endDate: new Date(cycle.endsAt),
            }
          : {}),
      };
      if (changed(row, values))
        row = await prisma.cycle.update({
          where: { id: row.id },
          data: values,
        });
    }
    if (row.isActive) hasActive = true;
    byNumber.set(cycle.number, row);
    byName.set(name.toLowerCase(), row);
    await mapRecord(runId, cycle.id, "cycle", row.id);
    await rememberCrosswalk(sourceKey, row.id);
  }

  if (cycles.length && enabled == null) {
    // A team that plans in cycles in Linear plans in cycles here.
    await prisma.team.updateMany({
      where: { id: teamId, cyclesEnabled: false },
      data: { cyclesEnabled: true },
    });
  }

  return { created };
}

const PROJECT_STATUS: Record<string, ProjectStatus> = {
  backlog: "BACKLOG",
  planned: "PLANNED",
  started: "IN_PROGRESS",
  completed: "COMPLETED",
  canceled: "CANCELLED",
};

async function ensureInitiative(
  teamId: string,
  runId: string,
  source: { id: string; name: string; targetDate?: string | null },
  workspaceId: string | null,
): Promise<{ id: string; created: boolean }> {
  const key = crosswalkKey(
    { workspaceId, source: "linear-api" },
    "initiative",
    source.id,
  );
  const mapped =
    (await crosswalkTarget(key)) ??
    (await mappedId({
      teamId,
      runId,
      sourceId: source.id,
      targetType: "initiative",
    }));

  if (
    mapped &&
    (await prisma.initiative.findFirst({
      where: {
        id: mapped,
        OR: [{ teamId }, ...(workspaceId ? [{ workspaceId }] : [])],
      },
      select: { id: true },
    }))
  ) {
    await rememberCrosswalk(key, mapped);
    await mapRecord(runId, source.id, "initiative", mapped);
    return { id: mapped, created: false };
  }
  let row = await prisma.initiative.findFirst({
    where: {
      OR: [{ teamId }, ...(workspaceId ? [{ workspaceId }] : [])],
      name: { equals: source.name, mode: "insensitive" },
    },
  });
  let created = false;

  if (!row) {
    row = await prisma.initiative.create({
      data: {
        teamId,
        workspaceId,
        name: text(source.name, 120).trim(),
        targetDate: date(source.targetDate),
      },
    });
    created = true;
  }
  await rememberCrosswalk(key, row.id);
  await mapRecord(runId, source.id, "initiative", row.id);

  return { id: row.id, created };
}

/**
 * The workspace project status a Linear project status became, by its source id. The mapping is
 * durable: a re-run finds the same row, and a name, type or colour that changed at the source is
 * brought over. Null when the source gave no usable id or type, so the project keeps only its
 * coarse status instead of being pointed at a guess.
 */
async function ensureProjectState(
  runId: string,
  workspaceId: string | null,
  source: NonNullable<LinearProjectNode["status"]>,
) {
  const type = source.type.toLowerCase();

  if (!workspaceId || !source.id || !isProjectStateType(type)) return null;
  const kind: ProjectStateKind = type;
  const data = {
    name: text(source.name, 40).trim() || kind,
    type: kind,
    position: source.position ?? 0,
    description: source.description ? text(source.description, 256) : null,
    color:
      source.color && isValidColor(source.color) ? source.color : STATE_COLORS[kind],
    indefinite: source.indefinite ?? false,
    archivedAt: date(source.archivedAt),
  };
  const row = await prisma.$transaction(async (tx) => {
    // Imports of several teams can encounter the same workspace flow simultaneously.
    await tx.$queryRaw`SELECT id FROM "Workspace" WHERE id = ${workspaceId} FOR UPDATE`;
    const existing = await tx.projectState.findUnique({
      where: { workspaceId_sourceId: { workspaceId, sourceId: source.id! } },
    }) ?? await tx.projectState.findFirst({
      where: { workspaceId, sourceId: null, type: kind, name: { equals: data.name, mode: "insensitive" } },
    });
    const updatedAt = date(source.updatedAt) ?? undefined;
    if (!existing) return tx.projectState.create({
      data: { workspaceId, sourceId: source.id, ...data, createdAt: date(source.createdAt) ?? undefined, updatedAt },
    });
    if (existing.sourceId && !changed(existing, data)) return existing;
    if (existing.sourceId && updatedAt && existing.updatedAt > updatedAt) return existing;
    const saved = await tx.projectState.update({
      where: { id: existing.id },
      data: { ...data, sourceId: source.id, updatedAt },
    });
    if (existing.type !== kind) await tx.project.updateMany({
      where: { statusId: saved.id },
      data: { status: STATE_CATEGORY[kind], revision: { increment: 1 } },
    });
    return saved;
  });
  await mapRecord(runId, source.id, "project-state", row.id);
  return row;
}

export async function importLinearProjects(
  teamId: string,
  apiKey: string,
  teamKey: string,
  runId: string,
  ctx: {
    requestedById: string;
    workspaceId: string | null;
    members: Map<string, string>;
    page?: { after: string | null };
    /** The run's report and how it writes one line, for the pictures inside a document. */
    report?: MediaReport;
    say?: (message: string) => void;
  },
): Promise<{
  created: number;
  updated: number;
  milestones: number;
  documents: number;
  initiatives: number;
  /** The pictures brought over from inside project documents. */
  inlineMedia: number;
  next?: string;
}> {
  const counts = {
    created: 0,
    updated: 0,
    milestones: 0,
    documents: 0,
    initiatives: 0,
    inlineMedia: 0,
  };
  const report: MediaReport = ctx.report ?? {};
  const say = ctx.say ?? (() => {});
  let after = ctx.page?.after ?? undefined;
  const cursors = new Set<string>(after ? [after] : []);
  const scope = { workspaceId: ctx.workspaceId, source: "linear-api" };
  if (!after && ctx.workspaceId) {
    const statuses = await fetchLinearProjectStatuses(apiKey);
    await rememberInventory(runId, "project-state", statuses);
    for (const status of statuses) {
      if (!(await ensureProjectState(runId, ctx.workspaceId, status)))
        say("Unsupported project status " + status.id + " (" + status.type + ")");
    }
  }

  do {
    const page = await fetchLinearProjects(apiKey, teamKey, { after });

    await rememberInventory(runId, "project", page.nodes);
    for (const node of page.nodes) {
      const name = text(node.name, 120).trim();

      if (!name) continue;
      const initiativeIds = new Set<string>();
      let initiativeId: string | null = null;

      for (const source of node.initiatives?.nodes ?? []) {
        if (!source.id) continue;
        const initiative = await ensureInitiative(
          teamId,
          runId,
          source,
          ctx.workspaceId,
        );

        initiativeIds.add(initiative.id);
        if (!initiativeId) initiativeId = initiative.id;
        if (initiative.created) counts.initiatives++;
      }
      let startDate = date(node.startDate);
      const targetDate = date(node.targetDate);

      // A project whose start slipped past its target keeps its target; the start is dropped.
      if (startDate && targetDate && startDate > targetDate) startDate = null;
      const state = node.status
        ? await ensureProjectState(runId, ctx.workspaceId, node.status)
        : null;
      const sourceType = state?.type ?? (node.status?.type ?? "").toLowerCase();
      const data = {
        name,
        summary: text(node.description, 10_000),
        // The coarse category follows the status. A `paused` status is still in progress, where
        // it used to fall back to backlog because nothing kept the status itself.
        status:
          STATE_CATEGORY[sourceType as ProjectStateKind] ??
          PROJECT_STATUS[sourceType] ??
          "BACKLOG",
        statusId: state?.id ?? null,
        leadId: node.lead?.email
          ? (ctx.members.get(node.lead.email.toLowerCase()) ?? null)
          : null,
        startDate,
        targetDate,
        icon: text(node.icon, 16).trim() || null,
        color: linearColor(node.color, null),
        initiativeId,
        archivedAt: date(node.archivedAt),
      };
      const projectKey = crosswalkKey(scope, "project", node.id);
      const priorProject = (
        await crosswalkEntries(scope, "project", [node.id])
      ).get(node.id);
      const mappedProject = priorProject?.targetId;
      const upstream = date(node.updatedAt);
      const alreadyImported = priorProject?.sourceUpdatedAt;
      let row = await prisma.project.findFirst({
        where: mappedProject
          ? { id: mappedProject, teamId }
          : { teamId, name: { equals: name, mode: "insensitive" } },
      });

      if (mappedProject && !row) {
        say(
          `Project "${name}" belongs to another team. Verify access before sharing it.`,
        );
        continue;
      }
      if (!row) {
        row = await prisma.project.create({
          data: {
            teamId,
            ...data,
            createdAt: date(node.createdAt) ?? undefined,
            updatedAt: date(node.updatedAt) ?? undefined,
          },
        });
        counts.created++;
      } else if (
        changed(row, data) &&
        (!alreadyImported || (upstream && upstream > alreadyImported))
      ) {
        if (alreadyImported && row.updatedAt > alreadyImported) {
          say(
            `Project "${name}" changed locally and in Linear. Local changes were preserved.`,
          );
          continue;
        }
        row = await prisma.project.update({
          where: { id: row.id, updatedAt: row.updatedAt },
          data: { ...data, updatedAt: upstream ?? undefined },
        });
        counts.updated++;
      }
      await mapRecord(runId, node.id, "project", row.id);
      await rememberCrosswalk(projectKey, row.id, date(node.updatedAt));
      const projectId = row.id;

      if (initiativeIds.size) {
        await prisma.projectInitiative.createMany({
          data: Array.from(initiativeIds, (id) => ({
            projectId,
            initiativeId: id,
          })),
          skipDuplicates: true,
        });
      }
      for (const file of node.attachments?.nodes ?? []) {
        if (!file.id || !file.url) {
          say(`${name}: missing project attachment ID or URL`);
          continue;
        }
        const sourceId = file.id;
        const where = { projectId_sourceId: { projectId, sourceId } };
        const prior = await prisma.projectFile.findUnique({ where });

        if (
          (prior?.contentHash && (await storedMediaMatches(prior)) !== false) ||
          (prior?.url === file.url &&
            prior?.name === linearFileName(file) &&
            !isLinearFile(file))
        )
          continue;
        const filename = linearFileName(file);
        const data: {
          name: string;
          url: string;
          contentHash?: string;
          size?: number;
          contentType?: string;
        } = { name: filename, url: file.url };

        if (isLinearFile(file)) {
          try {
            if (!objectStorageConfigured())
              throw new Error("Object storage unavailable");
            const blob = await fetchLinearFile(apiKey, file);
            if (
              prior?.contentHash &&
              createHash("sha256").update(blob.bytes).digest("hex") !==
                prior.contentHash
            )
              throw new Error("File content differs from the recorded digest");
            const saved = await putObject(
              `verk/${teamId}/projects/${projectId}/${filename}`,
              blob.bytes,
              { contentType: blob.contentType, addRandomSuffix: true },
            );

            Object.assign(data, {
              url: saved.url,
              size: blob.bytes.length,
              contentType: blob.contentType,
              contentHash: createHash("sha256")
                .update(blob.bytes)
                .digest("hex"),
            });
          } catch (error) {
            say(
              `${name}: ${filename} could not be copied (${error instanceof Error ? error.message : "download failed"})`,
            );
            continue;
          }
        } else if (!/^https?:\/\//i.test(file.url)) {
          say(`${name}: unsupported project link protocol`);
          continue;
        }
        await prisma.projectFile.upsert({
          where,
          create: { ...data, projectId, sourceId },
          update: data,
        });
      }

      for (const milestone of node.projectMilestones?.nodes ?? []) {
        const milestoneKey = crosswalkKey(scope, "milestone", milestone.id);
        const mappedMilestone = await crosswalkTarget(milestoneKey);
        const seen =
          mappedMilestone ??
          (await mappedId({
            teamId,
            runId,
            sourceId: milestone.id,
            targetType: "milestone",
          }));

        if (
          seen &&
          (await prisma.milestone.findFirst({
            where: { id: seen, projectId },
            select: { id: true },
          }))
        ) {
          await rememberCrosswalk(milestoneKey, seen);
          await mapRecord(runId, milestone.id, "milestone", seen);
          continue;
        }
        if (mappedMilestone) {
          say(`${name}: milestone moved to another project`);
          continue;
        }
        const milestoneName = text(milestone.name, 120).trim();

        if (!milestoneName) continue;
        const found = await prisma.milestone.findFirst({
          where: {
            projectId: row.id,
            name: { equals: milestoneName, mode: "insensitive" },
          },
          select: { id: true },
        });
        let milestoneRowId = found?.id ?? null;

        if (!milestoneRowId) {
          const made = await prisma.milestone.create({
            data: {
              projectId: row.id,
              name: milestoneName,
              targetDate: date(milestone.targetDate),
            },
            select: { id: true },
          });

          milestoneRowId = made.id;
          counts.milestones++;
        }
        await rememberCrosswalk(milestoneKey, milestoneRowId);
        await mapRecord(runId, milestone.id, "milestone", milestoneRowId);
      }
      for (const document of node.documents?.nodes ?? []) {
        const docKey = crosswalkKey(scope, "document", document.id);
        const entry = (
          await crosswalkEntries(scope, "document", [document.id])
        ).get(document.id);
        const mappedDocument = entry?.targetId;
        const seen =
          mappedDocument ??
          (await mappedId({
            teamId,
            runId,
            sourceId: document.id,
            targetType: "document",
          }));

        const existing = seen
          ? await prisma.document.findFirst({
              where: { id: seen, teamId, projectId },
              select: {
                id: true,
                body: true,
                updatedAt: true,
                archivedAt: true,
                currentRevisionId: true,
                revision: true,
                assets: {
                  select: {
                    id: true,
                    name: true,
                    url: true,
                    size: true,
                    contentHash: true,
                  },
                },
              },
            })
          : null;
        const upstream = date(document.updatedAt);
        if (existing) {
          await rememberCrosswalk(docKey, existing.id);
          await mapRecord(runId, document.id, "document", existing.id);
          const earlier = entry?.sourceUpdatedAt;
          const needsRepair = inlineMedia(existing.body).length > 0;
          if (!needsRepair && (!earlier || !upstream || upstream <= earlier))
            continue;
          if (
            existing.revision !== 0 ||
            existing.archivedAt ||
            existing.currentRevisionId ||
            !earlier ||
            !upstream ||
            upstream < earlier ||
            +existing.updatedAt !== +earlier
          ) {
            say(
              `${name}: document ${document.id} has local changes or no previous timestamp. Review the source copy.`,
            );
            continue;
          }
        } else if (mappedDocument) {
          say(`${name}: document moved to another project`);
          continue;
        }
        const documentId = existing?.id ?? documentKey();
        const assets: (import("@/lib/import/inline-media").ImportedMedia & {
          id: string;
          workspaceId: string;
          createdById: string;
        })[] = [];
        const body = await bringInlineMedia({
          text: document.content ?? "",
          apiKey,
          keyPrefix: `verk-assets/${ctx.workspaceId}/${documentId}`,
          reuse: async (name) => {
            const prior = existing?.assets.find((asset) => asset.name === name);
            return prior &&
              ctx.workspaceId &&
              (await storedMediaMatches(prior)) !== false
              ? assetMarkdownPath(ctx.workspaceId, documentId, prior.id, name)
              : null;
          },
          register: (asset) => {
            if (!ctx.workspaceId)
              throw new Error("No workspace for this document");
            const id = documentKey();

            assets.push({
              ...asset,
              id,
              workspaceId: ctx.workspaceId,
              createdById: ctx.requestedById,
            });

            return assetMarkdownPath(
              ctx.workspaceId,
              documentId,
              id,
              asset.name,
            );
          },
          label: `document "${text(document.title, 200).trim() || "Untitled"}"`,
          counts,
          report,
          say,
        });
        const saved = await prisma.$transaction(async (tx) => {
          if (existing && docKey) {
            const updated = await tx.document.update({
              where: {
                id: existing.id,
                teamId,
                projectId,
                updatedAt: existing.updatedAt,
                revision: 0,
                archivedAt: null,
                currentRevisionId: null,
              },
              data: {
                title: text(document.title, 200).trim() || "Untitled",
                body,
                updatedAt: upstream ?? existing.updatedAt,
                updatedById: ctx.requestedById,
                ...(assets.length ? { assets: { create: assets } } : {}),
              },
              select: { id: true },
            });
            await tx.sourceMapping.update({
              where: {
                workspaceId_source_resourceType_sourceId: docKey,
                targetId: existing.id,
              },
              data: { sourceUpdatedAt: upstream },
            });
            return updated;
          }
          const created = await tx.document.create({
            data: {
              teamId,
              id: documentId,
              grants: {
                create: {
                  subjectType: "TEAM",
                  subjectId: teamId,
                  workspaceId: ctx.workspaceId,
                  grantedById: ctx.requestedById,
                  capability: "VIEW",
                },
              },
              workspaceId: ctx.workspaceId,
              title: text(document.title, 200).trim() || "Untitled",
              // A picture pasted into the document comes with it, as it does for an issue.
              body,
              ...(assets.length ? { assets: { create: assets } } : {}),
              updatedById: ctx.requestedById,
              projectId,
              createdAt: date(document.createdAt) ?? undefined,
              updatedAt: date(document.updatedAt) ?? undefined,
            },
            select: { id: true },
          });

          if (docKey)
            await tx.sourceMapping.create({
              data: {
                ...docKey,
                targetId: created.id,
                sourceUpdatedAt: date(document.updatedAt),
              },
            });
          return created;
        });
        await mapRecord(runId, document.id, "document", saved.id);
        counts.documents++;
      }
    }
    after = nextLinearCursor(page, cursors);
    if (ctx.page && after) return { ...counts, next: after };
  } while (after);

  return counts;
}

export async function importLinearMembers(
  teamId: string,
  apiKey: string,
  teamKey: string,
  runId: string,
  opts: {
    scope?: { workspaceId: string | null; source: string };
    invite: boolean;
    invitedById: string;
    origin: string;
  },
): Promise<{ mapped: number; missing: number; invited: number }> {
  const members = await fetchLinearTeamMembers(apiKey, teamKey);
  await rememberInventory(runId, "user", members);
  const rows = await prisma.membership.findMany({
    where: { teamId },
    select: { userId: true, user: { select: { email: true } } },
  });
  const byEmail = new Map(
    rows.map((row) => [row.user.email.toLowerCase(), row.userId] as const),
  );
  const counts = { mapped: 0, missing: 0, invited: 0 };

  for (const member of members) {
    const userId = byEmail.get(member.email.toLowerCase());

    if (userId) {
      await mapRecord(runId, member.id, "user", userId);
      if (opts.scope)
        await rememberCrosswalk(
          crosswalkKey(opts.scope, "user", member.id),
          userId,
        );
      counts.mapped++;
      continue;
    }
    if (!member.active) continue;
    counts.missing++;

    if (!opts.invite) continue;
    const pending = await prisma.invite.findFirst({
      where: { teamId, email: member.email.toLowerCase(), acceptedAt: null },
      select: { id: true },
    });

    if (pending) continue;
    try {
      await createInvite(
        teamId,
        opts.invitedById,
        { email: member.email, role: "MEMBER" },
        "ADMIN",
        opts.origin,
      );
      counts.invited++;
    } catch {
      // A person the invite service refuses (already invited, a bad address) stays in the
      // report through the count it did not move.
    }
  }

  return counts;
}
