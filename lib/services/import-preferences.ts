import type {
  Estimate,
  ImportRun,
  Prisma,
} from "@/lib/generated/prisma/client";
import { templateLabels } from "./issue-template-labels";
import { prisma } from "@/lib/db";
import { mapEstimate } from "@/lib/import/generic-csv";
import { nextLinearCursor } from "@/lib/import/linear-cursor";
import {
  fetchPreferencePage,
  type LinearTemplate,
  type LinearView,
} from "@/lib/import/linear-pages";
import {
  sourceObject,
  sourcePriorities,
  translateLinearFilter,
} from "@/lib/import/linear-view";
import { crosswalkKey, crosswalkTarget } from "@/lib/import/crosswalk";

type Resolve = (kind: string, id: string) => string;

function templateData(
  row: LinearTemplate,
  resolve: Resolve,
  estimates: readonly string[],
) {
  if (row.type.toLowerCase() !== "issue" || row.hasFormFields)
    throw new Error("Only plain issue templates are supported");
  const data = sourceObject(row.templateData);
  const supported = [
    "title",
    "description",
    "priority",
    "estimate",
    "labelIds",
    "teamId",
  ];
  if (
    Object.entries(data).some(
      ([key, value]) =>
        !supported.includes(key) &&
        value != null &&
        (!Array.isArray(value) || value.length),
    )
  )
    throw new Error("Template contains additional defaults");
  if (data.teamId && data.teamId !== row.team?.id)
    throw new Error("Template targets another team");
  const title = data.title ?? row.name;
  const description = data.description ?? row.content ?? "";
  if (
    typeof title !== "string" ||
    !title.trim() ||
    title.length > 200 ||
    typeof description !== "string" ||
    description.length > 20000
  )
    throw new Error(
      "Template text is too long or uses unsupported rich content",
    );
  const priority = sourcePriorities[Number(data.priority ?? 0)];
  if (!priority) throw new Error("Unsupported template priority");
  const estimate = mapEstimate(String(data.estimate ?? "")) as Estimate;
  if (
    (estimate !== "NONE" && !estimates.includes(estimate)) ||
    (estimate === "NONE" && Boolean(data.estimate))
  )
    throw new Error("Template estimate is outside this team's scale");
  const labels = data.labelIds ?? [];
  if (!Array.isArray(labels) || labels.length > 100)
    throw new Error("Invalid template label list");
  return {
    title,
    description,
    priority,
    estimate,
    ...templateLabels(labels.map((id) => resolve("label", String(id)))),
  };
}

function viewData(
  row: LinearView,
  resolve: Resolve,
  states: Map<string, string[]>,
) {
  if (
    row.modelName.toLowerCase() !== "issue" ||
    !row.team ||
    typeof row.shared !== "boolean"
  )
    throw new Error("Only team issue views are supported");
  const preferences = row.viewPreferencesValues;
  const layout = (preferences?.layout ?? "list").toUpperCase();
  if (layout !== "LIST" && layout !== "BOARD")
    throw new Error("Unsupported view layout");
  const group = (value: string | null | undefined) => {
    if (!value) return undefined;
    const name =
      value.toLowerCase() === "state" ? "status" : value.toLowerCase();
    if (
      !["none", "status", "priority", "assignee", "project", "cycle"].includes(
        name,
      )
    )
      throw new Error("Unsupported grouping");
    return name;
  };
  const listGroup = group(preferences?.issueGrouping);
  const listSub = group(preferences?.issueSubGrouping);
  if (
    layout === "BOARD" &&
    (listGroup === "cycle" ||
      listGroup === "none" ||
      (listSub && listSub !== "none"))
  )
    throw new Error("Unsupported board grouping");
  const filter = translateLinearFilter(
    row.filterData,
    row.team.id,
    resolve,
    states,
  );
  return {
    layout: layout as "LIST" | "BOARD",
    shared: row.shared,
    ownerId: resolve("user", row.owner.id),
    pinned: false,
    filterJson: {
      version: 2,
      filter,
      ...(listGroup ? { listGroup } : {}),
      ...(listSub ? { listSub } : {}),
    } as Prisma.InputJsonObject,
  };
}

export async function importPreferences(
  run: ImportRun,
  apiKey: string,
  teamKey: string,
  sourceTeam: string,
  kind: "templates" | "views",
  estimates: readonly string[],
  say: (message: string) => void,
) {
  const page = await fetchPreferencePage(apiKey, teamKey, run.cursor, kind);
  const after = nextLinearCursor(page, new Set(run.cursor ? [run.cursor] : []));
  const mappings = await prisma.importMapping.findMany({
    where: {
      runId: run.id,
      targetType: {
        in: ["state", "label", "user", "project", "milestone", "cycle"],
      },
    },
    select: { targetType: true, sourceId: true, targetId: true },
  });
  const ids = new Map(
    mappings.map((row) => [row.targetType + ":" + row.sourceId, row.targetId]),
  );
  const resolve: Resolve = (type, id) => {
    const target = ids.get(type + ":" + id);
    if (!target) throw new Error("Unmapped " + type);
    return target;
  };
  const states = new Map<string, string[]>();
  const workflow = await prisma.workflowStatus.findMany({
    where: { teamId: run.teamId },
  });
  for (const item of workflow) {
    const key = item.key === "duplicate" ? "duplicate" : item.type;
    states.set(key, [...(states.get(key) ?? []), item.id]);
  }
  let created = 0;
  for (const row of page.nodes) {
    const resourceType = "modelName" in row ? "view" : "template";
    const key = crosswalkKey(run, resourceType, row.id);
    const label = resourceType + " " + row.id;
    if (
      !key ||
      row.team?.id !== sourceTeam ||
      !row.name.trim() ||
      row.name.length > 80
    ) {
      say(label + " requires manual team or name mapping");
      continue;
    }
    const existing = await crosswalkTarget(key);
    if (existing) {
      const where = { id: existing, teamId: run.teamId };
      const local =
        resourceType === "view"
          ? await prisma.savedView.findFirst({ where, select: { id: true } })
          : await prisma.issueTemplate.findFirst({
              where,
              select: { id: true },
            });
      const mapping = await prisma.sourceMapping.findUnique({
        where: { workspaceId_source_resourceType_sourceId: key },
        select: { sourceUpdatedAt: true },
      });
      if (
        !local ||
        !mapping?.sourceUpdatedAt ||
        mapping.sourceUpdatedAt < new Date(row.updatedAt)
      )
        say(
          label +
            " changed or moved. Existing settings were preserved for review.",
        );
      continue;
    }
    const base = {
      name: row.name.trim(),
      teamId: run.teamId,
      createdAt: new Date(row.createdAt),
    };
    let view: ReturnType<typeof viewData> | undefined;
    let template: ReturnType<typeof templateData> | undefined;
    try {
      if ("modelName" in row) view = viewData(row, resolve, states);
      else template = templateData(row, resolve, estimates);
    } catch (error) {
      say(
        label +
          " skipped. " +
          (error instanceof Error
            ? error.message
            : "Unsupported configuration"),
      );
      continue;
    }
    if (
      view &&
      !(await prisma.membership.findUnique({
        where: { userId_teamId: { userId: view.ownerId, teamId: run.teamId } },
      }))
    ) {
      say(label + " has no current owner in this team");
      continue;
    }
    await prisma.$transaction(async (tx) => {
      const target = view
        ? await tx.savedView.create({
            data: { ...base, ...view, updatedAt: new Date(row.updatedAt) },
          })
        : await tx.issueTemplate.create({
            data: { ...base, ...template!, updatedAt: new Date(row.updatedAt) },
          });
      await tx.sourceMapping.create({
        data: {
          ...key,
          targetId: target.id,
          sourceUpdatedAt: new Date(row.updatedAt),
        },
      });
    });
    created++;
  }
  return { created, after };
}
