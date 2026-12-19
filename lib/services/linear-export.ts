import type { Prisma } from "@/lib/generated/prisma/client";

import { createHash } from "node:crypto";

import { sanitizeFileName } from "@/lib/attachment-files";
import { assetMarkdownPath } from "@/lib/services/knowledge-assets";
import type { IssueAccess } from "@/lib/services/guest-scope";
import { accessibleKnowledgeDocIds } from "@/lib/services/knowledge-policy";
import { prisma } from "@/lib/db";
import {
  csvDate,
  isoOrEmpty,
  LINEAR_EXPORT_COLUMNS,
  linearPriority,
  toCsv,
  type LinearExportIssue,
} from "@/lib/export";
import { FILE_URL_PREFIX, openObject } from "@/lib/object-storage";
import { EXPORT_LIMIT } from "@/lib/services/export";
import { readableIssueScope } from "@/lib/services/guest-scope";
import { resolveTeamKeys } from "@/lib/services/team-keys";
import { zipStore, type ZipEntry } from "@/lib/zip";

/**
 * An export in Linear's shape (ADR 0022, work package 1.7): a ZIP holding `issues.csv` in
 * Linear's CSV columns, project documents as Markdown, attached files as files, and
 * `attachments.csv`, which lists every file and link with the issue it belongs to. Issue rows
 * follow the team's export cap; documents, files and links are the ones of those issues.
 */

/** The most one export reads from object storage for a single file. */
const FILE_LIMIT = 50 * 1024 * 1024;
const EXPORT_FILE_BUDGET = 256 * 1024 * 1024;

async function readFileBytes(object: Response, limit: number) {
  if (!object.body) return null;
  const reader = object.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;

  try {
    for (;;) {
      const { value, done } = await reader.read();

      if (done) return Buffer.concat(chunks, size);
      size += value.length;
      if (size > limit) {
        await reader.cancel();

        return null;
      }
      chunks.push(value);
    }
  } catch {
    return null;
  }
}
const digest = (data: string | Uint8Array) =>
  createHash("sha256").update(data).digest("hex");

export type LinearExportSummary = {
  issues: number;
  documents: number;
  files: number;
  links: number;
  /** Files whose bytes are no longer in storage. They are listed, never dropped in silence. */
  missingFiles: number;
  truncated: boolean;
};

const ISSUE_SELECT = {
  id: true,
  number: true,
  title: true,
  description: true,
  priority: true,
  estimate: true,
  dueDate: true,
  createdAt: true,
  updatedAt: true,
  startedAt: true,
  completedAt: true,
  canceledAt: true,
  archivedAt: true,
  triageAt: true,
  externalCreator: true,
  creator: { select: { email: true } },
  assignee: { select: { email: true } },
  labels: { select: { label: { select: { name: true } } } },
  project: { select: { name: true } },
  cycle: { select: { name: true } },
  milestone: { select: { name: true } },
  workflowStatus: { select: { name: true } },
  parent: { select: { number: true, id: true } },
} satisfies Prisma.IssueSelect;

type IssueRow = Prisma.IssueGetPayload<{ select: typeof ISSUE_SELECT }>;

/** One line of `attachments.csv`: where a file or link is, and the issue it belongs to. */
type AttachmentListing = {
  Issue: string;
  Name: string;
  /** `file`, `link`, or `missing` when the file's bytes are gone from storage. */
  Kind: string;
  /** Inside the archive for a file; the address for a link or a file stored elsewhere. */
  Path: string;
  Size: number;
  "Content Type": string;
};

const LISTING_COLUMNS = [
  "Issue",
  "Name",
  "Kind",
  "Path",
  "Size",
  "Content Type",
] as const;

/** `spec.png` next to `spec.png` becomes `spec (2).png`, as a filesystem would offer. */
export function uniqueName(name: string, taken: Set<string>): string {
  const dot = name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const extension = dot > 0 ? name.slice(dot) : "";
  let candidate = name;

  for (let n = 2; taken.has(candidate); n++)
    candidate = `${stem} (${n})${extension}`;
  taken.add(candidate);

  return candidate;
}

/** A folder or file name for the archive: lower case, letters, digits and dashes. */
export function slugPart(text: string, fallback: string): string {
  const slug = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);

  return slug || fallback;
}

/** One issue as a row of Linear's CSV. Dates are ISO; the due date is the form the importer reads. */
export function toLinearRow(
  issue: IssueRow,
  ctx: { key: string; url: string; files: { name: string; path: string }[] },
): LinearExportIssue {
  return {
    ID: `${ctx.key}-${issue.number}`,
    Title: issue.title,
    Description: issue.description,
    Priority: linearPriority(issue.priority),
    Status: issue.triageAt ? "Triage" : (issue.workflowStatus?.name ?? ""),
    // The email alone: the importer matches assignees by it.
    Assignee: issue.assignee?.email ?? "",
    Labels: issue.labels.map((item) => item.label.name).join(", "),
    Project: issue.project?.name ?? "",
    Cycle: issue.cycle?.name ?? "",
    Milestone: issue.milestone?.name ?? "",
    "Parent issue": issue.parent ? `${ctx.key}-${issue.parent.number}` : "",
    "Creator Email": issue.externalCreator ? "" : (issue.creator?.email ?? ""),
    "Archived At": isoOrEmpty(issue.archivedAt),
    "Created At": isoOrEmpty(issue.createdAt),
    "Updated At": isoOrEmpty(issue.updatedAt),
    "Started At": isoOrEmpty(issue.startedAt),
    "Completed At": isoOrEmpty(issue.completedAt),
    "Canceled At": isoOrEmpty(issue.canceledAt),
    "Due Date": csvDate(issue.dueDate),
    Estimate: issue.estimate === "NONE" ? "" : issue.estimate,
    "Attachment Names": ctx.files.map((file) => file.name).join(", "),
    "Attachment URLs": ctx.files.map((file) => file.path).join(", "),
    Link: ctx.url,
  };
}

/**
 * Builds the archive. One request's worth of work, like the team's CSV export: issue rows are
 * capped, and files are read from storage one at a time so a big team never loads them all at once.
 */
export type ExportPhase = "issues" | "documents" | "projects";
export class ExportPartFull extends Error {}
export async function buildLinearExport(
  teamId: string,
  teamSlug: string,
  opts: {
    includeArchived?: boolean;
    userId?: string | null;
    origin: string;
    access?: IssueAccess;
    chunk?: {
      phase: ExportPhase;
      afterId: string | null;
      afterNumber: number;
      limit: number;
      cutoff: Date;
      number: number;
    };
  },
): Promise<{
  bytes: Uint8Array<ArrayBuffer>;
  summary: LinearExportSummary;
  issueIds: string[];
  documentIds: string[];
  projectIds: string[];
  lastNumber: number;
  lastId: string | null;
  more: boolean;
}> {
  const { key } = await resolveTeamKeys(teamId, teamSlug);
  const scope = await readableIssueScope(teamId, opts.userId, opts.access);
  const chunk = opts.chunk;
  const limit = chunk?.limit ?? EXPORT_LIMIT;
  const cutoff = chunk ? { createdAt: { lte: chunk.cutoff } } : {};
  const archived = opts.includeArchived ? {} : { archivedAt: null };
  const team = await prisma.team.findUnique({
    where: { id: teamId },
    select: { workspaceId: true },
  });
  const workspace = team?.workspaceId
    ? await prisma.workspace.findUnique({
        where: { id: team.workspaceId },
        select: { slug: true },
      })
    : null;
  const issueUrl = (number: number) =>
    `${opts.origin}/${workspace?.slug ?? ""}/issue/${key}-${number}`;

  const issues =
    chunk && chunk.phase !== "issues"
      ? []
      : await prisma.issue.findMany({
          where: {
            teamId,
            ...archived,
            ...cutoff,
            ...(chunk ? { number: { gt: chunk.afterNumber } } : {}),
            ...(scope ? { AND: [scope] } : {}),
          },
          orderBy: { number: "asc" },
          take: limit + 1,
          select: {
            ...ISSUE_SELECT,
            comments: {
              where: cutoff,
              orderBy: [{ createdAt: "asc" }, { id: "asc" }],
              select: {
                id: true,
                parentId: true,
                body: true,
                createdAt: true,
                updatedAt: true,
                sourceAuthorName: true,
                sourceReactions: true,
                editedAt: true,
                resolvedAt: true,
                resolvingUserId: true,
                resolvingCommentId: true,
                author: { select: { email: true } },
                reactions: { select: { emoji: true, userId: true } },
              },
            },
            activities: {
              where: cutoff,
              orderBy: { createdAt: "asc" },
              select: {
                field: true,
                fromValue: true,
                toValue: true,
                createdAt: true,
                actor: { select: { email: true } },
              },
            },
            stateHistory: {
              where: chunk ? { startedAt: { lte: chunk.cutoff } } : undefined,
              orderBy: { startedAt: "asc" },
              select: {
                stateId: true,
                sourceId: true,
                name: true,
                type: true,
                startedAt: true,
                endedAt: true,
              },
            },
          },
        });
  const truncated = !chunk && issues.length > limit;
  const page = issues.slice(0, limit);
  const issueIds = page.map((issue) => issue.id);
  const allowedDocs =
    opts.userId && (!chunk || chunk.phase === "documents")
      ? await accessibleKnowledgeDocIds(teamId, {
          type: "user",
          userId: opts.userId,
        })
      : [];
  const [docPage, attachments, links, projectPage, relations] =
    await Promise.all([
      chunk && chunk.phase !== "documents"
        ? []
        : prisma.document.findMany({
            where: {
              teamId,
              ...cutoff,
              projectId: { not: null },
              project: { teamId, ...archived },
              id: { in: allowedDocs, gt: chunk?.afterId ?? undefined },
            },
            orderBy: { id: "asc" },
            take: chunk ? limit + 1 : undefined,
            select: {
              id: true,
              workspaceId: true,
              assets: {
                select: {
                  id: true,
                  url: true,
                  name: true,
                  contentHash: true,
                  size: true,
                },
                orderBy: { id: "asc" },
              },
              title: true,
              body: true,
              updatedAt: true,
              project: { select: { name: true } },
            },
          }),
      prisma.attachment.findMany({
        where: { issueId: { in: issueIds }, ...cutoff },
        orderBy: { createdAt: "asc" },
        select: {
          issueId: true,
          contentHash: true,
          name: true,
          url: true,
          size: true,
          contentType: true,
          issue: { select: { number: true } },
        },
      }),
      prisma.issueLink.findMany({
        where: { issueId: { in: issueIds }, ...cutoff },
        orderBy: { createdAt: "asc" },
        select: { url: true, title: true, issue: { select: { number: true } } },
      }),
      chunk && chunk.phase !== "projects"
        ? []
        : prisma.projectFile.findMany({
            where: {
              project: { teamId, ...archived },
              ...cutoff,
              id: { gt: chunk?.afterId ?? undefined },
            },
            orderBy: { id: "asc" },
            take: chunk ? limit + 1 : undefined,
            select: {
              id: true,
              projectId: true,
              name: true,
              url: true,
              contentHash: true,
              size: true,
              contentType: true,
              project: { select: { name: true } },
            },
          }),
      issueIds.length
        ? prisma.issueRelation.findMany({
            where: {
              fromIssueId: { in: issueIds },
              toIssue: {
                teamId,
                ...archived,
                ...(scope ? { AND: [scope] } : {}),
              },
            },
            select: {
              fromIssue: { select: { number: true } },
              toIssue: { select: { id: true, number: true } },
              type: true,
            },
          })
        : [],
    ]);
  const documents = chunk ? docPage.slice(0, limit) : docPage;
  const projectFiles = chunk ? projectPage.slice(0, limit) : projectPage;
  const parentIds = page.flatMap((issue) =>
    issue.parent ? [issue.parent.id] : [],
  );
  const parents = new Set(
    parentIds.length
      ? (
          await prisma.issue.findMany({
            where: {
              teamId,
              id: { in: parentIds },
              ...archived,
              ...(scope ? { AND: [scope] } : {}),
            },
            select: { id: true },
          })
        ).map((p) => p.id)
      : [],
  );
  const more = Boolean(
    chunk &&
    (issues.length > limit ||
      docPage.length > limit ||
      projectPage.length > limit),
  );
  const lastId = documents.at(-1)?.id ?? projectFiles.at(-1)?.id ?? null;

  // Names are unique inside a folder, so two files called `spec.png` never overwrite each other.
  const used = new Map<string, Set<string>>();
  const uniqueIn = (folder: string, name: string) => {
    const taken = used.get(folder) ?? new Set<string>();

    used.set(folder, taken);

    return uniqueName(sanitizeFileName(name), taken);
  };
  const fileEntries: ZipEntry[] = [];
  const listing: AttachmentListing[] = [];
  const filesByIssue = new Map<string, { name: string; path: string }[]>();
  const keep = (issueId: string, file: { name: string; path: string }) => {
    const list = filesByIssue.get(issueId) ?? [];

    list.push(file);
    filesByIssue.set(issueId, list);
  };
  let missingFiles = 0;
  let remaining = EXPORT_FILE_BUDGET;
  const replacements = new Map<string, Map<string, string>>();

  function portable(issueId: string, body: string) {
    for (const [url, path] of replacements.get(issueId) ?? [])
      body = body.split(url).join(path);

    return body;
  }

  async function copyBytes(file: { url: string; contentHash?: string | null }) {
    const object = await openObject(file.url).catch(() => null);
    const declared = Number(object?.headers.get("content-length"));
    if (!object?.ok || declared > FILE_LIMIT) {
      await object?.body?.cancel().catch(() => undefined);
      return null;
    }
    if (chunk && limit > 1 && declared > remaining) {
      await object.body?.cancel().catch(() => undefined);
      throw new ExportPartFull();
    }
    const bytes = await readFileBytes(object, FILE_LIMIT);
    if (!bytes || (file.contentHash && digest(bytes) !== file.contentHash))
      return null;
    if (bytes.length > remaining) {
      if (chunk && limit > 1) throw new ExportPartFull();
      return null;
    }
    remaining -= bytes.length;
    return bytes;
  }
  for (const attachment of attachments) {
    const issueKey = `${key}-${attachment.issue.number}`;
    const record: AttachmentListing = {
      Issue: issueKey,
      Name: attachment.name,
      Kind: "file",
      Path: attachment.url,
      Size: attachment.size,
      "Content Type": attachment.contentType,
    };

    // A file kept by another store keeps the address it has.
    if (!attachment.url.startsWith(FILE_URL_PREFIX)) {
      listing.push(record);
      keep(attachment.issueId, { name: attachment.name, path: attachment.url });
      continue;
    }
    const bytes = await copyBytes(attachment);
    if (!bytes) {
      missingFiles++;
      listing.push({ ...record, Kind: "missing", Path: "" });
      continue;
    }
    const path = `attachments/${issueKey}/${uniqueIn(issueKey, attachment.name)}`;

    const paths =
      replacements.get(attachment.issueId) ?? new Map<string, string>();

    paths.set(attachment.url, path);
    replacements.set(attachment.issueId, paths);
    fileEntries.push({ name: path, data: bytes });
    listing.push({ ...record, Path: path, Size: bytes.byteLength });
    keep(attachment.issueId, { name: attachment.name, path });
  }

  const projectListing = [];
  for (const file of projectFiles) {
    const folder = "projects/" + slugPart(file.project.name, "project");
    const external = !file.contentHash && /^https?:\/\//i.test(file.url);
    const bytes = external ? null : await copyBytes(file);
    let path = external ? file.url : "";
    if (bytes) {
      path = folder + "/" + uniqueIn(folder, file.name);
      fileEntries.push({ name: path, data: bytes });
    } else if (!external) missingFiles++;
    projectListing.push({
      project: file.project.name,
      name: file.name,
      kind: external ? "link" : bytes ? "file" : "missing",
      path,
      size: file.size,
      contentType: file.contentType,
    });
  }
  const documentEntries: ZipEntry[] = [];
  const assets = [];
  for (const document of documents) {
    // The read asks for documents with a project, so this is set on every row. A document
    // that somehow lost its project is still exported, under a plain folder.
    const project = document.project?.name ?? "Untitled project";
    const folder = `documents/${slugPart(project, "project")}`;
    const name = `${uniqueIn(folder, `${slugPart(document.title, "document")}.md`)}`;

    let body = document.body;
    for (const asset of document.assets ?? []) {
      const bytes = await copyBytes(asset);
      let path = "";
      if (!bytes) missingFiles++;
      else {
        const filename = uniqueIn(folder + "/assets", asset.name);
        path = folder + "/assets/" + filename;
        fileEntries.push({ name: path, data: bytes });
        const workspaceId = document.workspaceId ?? team?.workspaceId;
        if (workspaceId)
          body = body
            .split(
              assetMarkdownPath(workspaceId, document.id, asset.id, asset.name),
            )
            .join(
              "./assets/" +
                encodeURIComponent(filename)
                  .replaceAll("(", "%28")
                  .replaceAll(")", "%29"),
            );
      }
      assets.push({
        document: folder + "/" + name,
        name: asset.name,
        path,
        missing: !bytes,
      });
    }
    documentEntries.push({
      name: `${folder}/${name}`,
      data: `# ${document.title}\n\n> Project: ${project} · Updated ${csvDate(document.updatedAt)}\n\n${body}\n`,
    });
  }

  const rows = page.map((issue) =>
    toLinearRow(
      {
        ...issue,
        parent:
          issue.parent && parents.has(issue.parent.id) ? issue.parent : null,
        description: portable(issue.id, issue.description),
      },
      {
        key,
        url: issueUrl(issue.number),
        files: filesByIssue.get(issue.id) ?? [],
      },
    ),
  );

  for (const link of links) {
    listing.push({
      Issue: `${key}-${link.issue.number}`,
      Name: link.title || link.url,
      Kind: "link",
      Path: link.url,
      Size: 0,
      "Content Type": "",
    });
  }
  const summary: LinearExportSummary = {
    issues: rows.length,
    documents: documentEntries.length,
    files: fileEntries.length,
    links: links.length,
    missingFiles,
    truncated,
  };
  const comments = page.flatMap((issue) =>
    (issue.comments ?? []).map(({ body, ...row }) => ({
      issue: key + "-" + issue.number,
      ...row,
      author: row.sourceAuthorName
        ? { name: row.sourceAuthorName, external: true }
        : row.author,
      body: portable(issue.id, body),
    })),
  );
  const credits = page.flatMap((issue) =>
    issue.externalCreator
      ? [
          {
            issue: key + "-" + issue.number,
            sourceAuthorName: issue.externalCreator,
          },
        ]
      : [],
  );
  const history = page.flatMap((issue) => [
    ...(issue.activities ?? []).map((row) => ({
      issue: key + "-" + issue.number,
      kind: "activity",
      ...row,
    })),
    ...(issue.stateHistory ?? []).map((row) => ({
      issue: key + "-" + issue.number,
      kind: "state",
      ...row,
    })),
  ]);
  const entries: ZipEntry[] = [
    { name: "issues.csv", data: toCsv(rows, [...LINEAR_EXPORT_COLUMNS]) },
    { name: "attachments.csv", data: toCsv(listing, [...LISTING_COLUMNS]) },
    ...(comments.length
      ? [{ name: "comments.json", data: JSON.stringify(comments) }]
      : []),
    ...(history.length
      ? [{ name: "history.json", data: JSON.stringify(history) }]
      : []),
    ...(relations.length
      ? [
          {
            name: "relations.json",
            data: JSON.stringify(
              relations.map((rel) => ({
                from: key + "-" + rel.fromIssue.number,
                to: key + "-" + rel.toIssue.number,
                type: rel.type,
              })),
            ),
          },
        ]
      : []),
    ...(assets.length
      ? [{ name: "document-assets.json", data: JSON.stringify(assets) }]
      : []),
    ...(projectListing.length
      ? [{ name: "project-files.json", data: JSON.stringify(projectListing) }]
      : []),
    ...(credits.length
      ? [{ name: "issue-authors.json", data: JSON.stringify(credits) }]
      : []),
    ...documentEntries,
    ...fileEntries,
  ];
  const integrity = entries.map(({ name, data }) => ({
    name,
    sha256: digest(data),
    size: typeof data === "string" ? Buffer.byteLength(data) : data.byteLength,
  }));

  entries.splice(2, 0, {
    name: "export.json",
    data: JSON.stringify(
      {
        format: "linear-export",
        version: 1,
        generatedAt: new Date().toISOString(),
        team: { key, workspace: workspace?.slug ?? null },
        ...summary,
        ...(chunk
          ? {
              part: chunk.number,
              phase: chunk.phase,
              cutoff: chunk.cutoff.toISOString(),
            }
          : {}),
        comments: comments.length,
        history: history.length,
        integrity,
      },
      null,
      2,
    ),
  });

  return {
    bytes: zipStore(entries),
    summary,
    issueIds: [
      ...new Set([
        ...issueIds,
        ...parents,
        ...relations.map((rel) => rel.toIssue.id),
      ]),
    ],
    documentIds: documents.map((doc) => doc.id),
    projectIds: [...new Set(projectFiles.map((file) => file.projectId))],
    lastNumber: page.at(-1)?.number ?? 0,
    lastId,
    more,
  };
}
