import { prisma } from "@/lib/db";
import { normalizeScale, scaleValues } from "@/lib/estimate-points";
import { parseLinearCsv, quoteCsvCell } from "@/lib/import/linear-csv";
import { fetchLinearIssuePages } from "@/lib/import/linear-pages";
import * as commentsService from "@/lib/services/comments";
import * as issuesService from "@/lib/services/issues";
import * as labelsService from "@/lib/services/labels";
import * as projectsService from "@/lib/services/projects";
import * as relationsService from "@/lib/services/relations";

/** What a Linear API import carries that its CSV export does not: keyed by Linear identifier. */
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
  }
>;

/** The link kind Verk shows for a URL; anything it does not recognise is a plain link. */
function linkKind(url: string): "figma" | "sentry" | "github" | "link" {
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

/** Linear relation types onto Verk ones; "similar" has no Verk equivalent and is skipped. */
const RELATION_TYPE: Record<string, "BLOCKS" | "RELATED" | "DUPLICATE"> = {
  blocks: "BLOCKS",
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
    select: { estimateScale: true },
  });
  const allowedEstimates = scaleValues(normalizeScale(team?.estimateScale));

  /** Cycles are matched by name or number text (case-insensitive); unknown ones are reported. */
  async function cycleIdFor(name: string) {
    const key = name.toLowerCase();

    if (cycleIdsByName.has(key)) return cycleIdsByName.get(key) ?? null;
    const cycle = await prisma.cycle.findFirst({
      where: { teamId, name: { equals: name, mode: "insensitive" } },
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
      where: { teamId, name },
    });
    const label =
      existing ?? (await labelsService.createLabel(teamId, { name }));

    labelIdsByName.set(key, label.id);

    return label.id;
  }

  async function projectIdFor(name: string) {
    const key = name.toLowerCase();
    const cached = projectIdsByName.get(key);

    if (cached) return cached;
    const existing = await prisma.project.findFirst({
      where: { teamId, name },
    });
    const project =
      existing ?? (await projectsService.createProject(teamId, { name }));

    projectIdsByName.set(key, project.id);

    return project.id;
  }

  for (const row of rows) {
    try {
      const labelIds = row.labels?.length
        ? await Promise.all(row.labels.map((name) => labelIdFor(name)))
        : undefined;
      const projectId = row.projectName
        ? await projectIdFor(row.projectName)
        : undefined;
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
      const issue = await issuesService.createIssue(teamId, userId, {
        title: row.title,
        description: row.description,
        status: row.status,
        priority: row.priority,
        ...(estimateOk && row.estimate !== "NONE"
          ? { estimate: row.estimate }
          : {}),
        ...(row.dueDate ? { dueDate: new Date(row.dueDate) } : {}),
        assigneeId: row.assigneeEmail
          ? (byEmail.get(row.assigneeEmail) ?? null)
          : null,
        ...(labelIds ? { labelIds } : {}),
        ...(projectId ? { projectId } : {}),
        ...(cycleId ? { cycleId } : {}),
      });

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
    const { setParent } = await import("@/lib/services/sub-issues");

    for (const link of parentLinks) {
      const parent = createdByIdentifier.get(link.parentIdentifier);

      if (!parent) {
        errors.push(
          `${link.title}: parent ${link.parentIdentifier} is not in this file, left as a top-level issue`,
        );
        continue;
      }
      try {
        await setParent(teamId, link.child, parent, "MEMBER", userId);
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

  for (const [identifier, extra] of Object.entries(extras)) {
    const issueId = createdByIdentifier.get(identifier);

    if (!issueId) continue;
    for (const comment of extra.comments) {
      try {
        const author = comment.authorEmail
          ? byEmail.get(comment.authorEmail.toLowerCase())
          : undefined;
        // A commenter who is not a member is credited in the text, so nothing reads as the importer's own words.
        const credit = author
          ? ""
          : `*${comment.authorName ?? "Unknown"} on Linear${comment.createdAt ? `, ${comment.createdAt.slice(0, 10)}` : ""}:*\n\n`;
        const created = await commentsService.addComment(
          teamId,
          issueId,
          author ?? userId,
          { body: `${credit}${comment.body}` },
        );

        if (comment.createdAt && created?.id) {
          await prisma.comment.update({
            where: { id: created.id },
            data: { createdAt: new Date(comment.createdAt) },
          });
        }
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

      if (!type || !target) continue;
      try {
        await relationsService.addRelation(
          teamId,
          issueId,
          { toIssueId: target, type },
          userId,
        );
        relations++;
      } catch (e) {
        errors.push(
          `${identifier}: relation to ${relation.relatedIdentifier} skipped (${e instanceof Error ? e.message : "failed"})`,
        );
      }
    }
  }

  return {
    created,
    total: rows.length,
    errors,
    comments,
    relations,
    attachments,
  };
}

/** Best-effort Linear GraphQL import using a personal API key. */
export async function importFromLinearApi(
  teamId: string,
  userId: string,
  apiKey: string,
  teamKey?: string,
) {
  const { nodes, capped } = await fetchLinearIssuePages(apiKey);
  const filtered = teamKey
    ? nodes.filter((n) => n.team?.key?.toLowerCase() === teamKey.toLowerCase())
    : nodes;

  const priorityMap: Record<number, string> = {
    0: "NONE",
    1: "URGENT",
    2: "HIGH",
    3: "MEDIUM",
    4: "LOW",
  };

  // The same columns as Linear's own CSV export, so one parser reads both. `quoteCsvCell`
  // quotes a cell that holds a comma, a quote or a line break, which a description often does,
  // and never rewrites the value (the export helper's formula guard would turn "-5" into "'-5").
  const header = [
    "ID",
    "Title",
    "Description",
    "Status",
    "Priority",
    "Estimate",
    "Due Date",
    "Assignee",
    "Labels",
    "Project",
    "Parent issue",
    "Cycle",
  ];
  const csvLines = [
    header.join(","),
    ...filtered.map((n) =>
      [
        n.identifier ?? "",
        n.title,
        n.description ?? "",
        n.state?.name ?? "Backlog",
        priorityMap[n.priority] ?? "No priority",
        n.estimate ?? "",
        n.dueDate ?? "",
        n.assignee?.email ?? "",
        (n.labels?.nodes ?? []).map((label) => label.name).join(", "),
        n.project?.name ?? "",
        n.parent?.identifier ?? "",
        n.cycle?.name ??
          (n.cycle?.number != null ? `Cycle ${n.cycle.number}` : ""),
      ]
        .map(quoteCsvCell)
        .join(","),
    ),
  ];

  const extras: ImportExtras = {};

  for (const n of filtered) {
    if (!n.identifier) continue;
    const comments = (n.comments?.nodes ?? []).map((comment) => ({
      body: comment.body,
      createdAt: comment.createdAt,
      authorName: comment.user?.name,
      authorEmail: comment.user?.email,
    }));
    const relations = (n.relations?.nodes ?? []).flatMap((relation) =>
      relation.relatedIssue
        ? [
            {
              type: relation.type,
              relatedIdentifier: relation.relatedIssue.identifier,
            },
          ]
        : [],
    );

    const attachments = (n.attachments?.nodes ?? []).filter((a) => a.url);

    if (comments.length || relations.length || attachments.length) {
      extras[n.identifier] = { comments, relations, attachments };
    }
  }

  const result = await importLinearCsv(
    teamId,
    userId,
    csvLines.join("\r\n"),
    extras,
  );

  return { ...result, capped };
}
