import type { LinearExportRun, Prisma } from "@/lib/generated/prisma/client";
import { createHash } from "node:crypto";
import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/errors";
import {
  deleteObject,
  listObjects,
  objectStorageKind,
  openObject,
  putObject,
  streamedObjectResponse,
} from "@/lib/object-storage";
import { readableIssueScope } from "@/lib/services/guest-scope";
import type { JobHandlerContext } from "@/lib/services/job-handlers";
import { enqueueJob } from "@/lib/services/jobs";
import { accessibleKnowledgeDocIds } from "@/lib/services/knowledge-policy";
import {
  buildLinearExport,
  ExportPartFull,
  type ExportPhase,
} from "@/lib/services/linear-export";

const active = ["queued", "running"];
const attempts = 4;
const lifetime = 24 * 60 * 60 * 1000;
const prefix = (runId: string) => `verk-exports/linear/${runId}/`;
const missing = () =>
  new AuthError("Export is unavailable or has expired", "NOT_FOUND", 404);

const publicFields = {
  id: true,
  status: true,
  createdAt: true,
  finishedAt: true,
  expiresAt: true,
  includeArchived: true,
  error: true,
  phase: true,
  parts: {
    orderBy: { number: "asc" },
    select: {
      number: true,
      size: true,
      sha256: true,
      summary: true,
      phase: true,
    },
  },
} satisfies Prisma.LinearExportRunSelect;

export function listLinearExports(teamId: string, userId: string) {
  return prisma.linearExportRun.findMany({
    where: {
      teamId,
      userId,
      status: { not: "cancelled" },
      expiresAt: { gt: new Date() },
    },
    select: publicFields,
    orderBy: { createdAt: "desc" },
    take: 10,
  });
}

export async function getLinearExport(
  teamId: string,
  userId: string,
  id: string,
) {
  const run = await prisma.linearExportRun.findFirst({
    where: {
      id,
      userId,
      teamId,
      status: { not: "cancelled" },
      expiresAt: { gt: new Date() },
    },
    select: publicFields,
  });
  if (!run) throw missing();
  return run;
}

async function access(teamId: string, userId: string) {
  const membership = await prisma.membership.findUnique({
    where: { userId_teamId: { userId, teamId } },
    select: {
      role: true,
      guestProjectIds: true,
      user: { select: { disabled: true } },
      team: { select: { slug: true, workspaceId: true } },
    },
  });
  if (!membership || membership.user.disabled || membership.role === "GUEST")
    throw new AuthError("Team membership required");
  return membership;
}

function privateStore() {
  if (objectStorageKind() !== "s3")
    throw new AuthError(
      "Background exports require private S3 storage",
      "STORAGE_UNAVAILABLE",
      503,
    );
}

async function queue(
  tx: Prisma.TransactionClient,
  run: LinearExportRun,
  number: number,
) {
  await enqueueJob(
    {
      kind: "export.linear",
      teamId: run.teamId,
      workspaceId: run.workspaceId,
      payload: { runId: run.id, number },
      dedupeKey: `export.linear:${run.id}:${number}`,
      maxAttempts: attempts,
    },
    tx,
  );
}

export async function startLinearExport(
  teamId: string,
  userId: string,
  includeArchived: boolean,
) {
  privateStore();
  const { team } = await access(teamId, userId);
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Membership" WHERE "teamId"=${teamId} AND "userId"=${userId} FOR UPDATE`;
    const current = await tx.linearExportRun.findFirst({
      where: {
        teamId,
        userId,
        status: { in: active },
        expiresAt: { gt: new Date() },
      },
      select: publicFields,
    });
    if (current) {
      if (current.includeArchived !== includeArchived)
        throw new AuthError(
          "Finish or cancel your active export first",
          "CONFLICT",
          409,
        );
      return current;
    }
    const run = await tx.linearExportRun.create({
      data: {
        teamId,
        workspaceId: team.workspaceId,
        userId,
        includeArchived,
        expiresAt: new Date(Date.now() + lifetime),
      },
    });
    await queue(tx, run, 1);
    await enqueueJob(
      {
        kind: "export.linear.cleanup",
        payload: { runId: run.id },
        runAt: run.expiresAt,
        maxAttempts: 20,
      },
      tx,
    );
    return tx.linearExportRun.findUniqueOrThrow({
      where: { id: run.id },
      select: publicFields,
    });
  });
}

export async function cancelLinearExport(
  teamId: string,
  userId: string,
  id: string,
) {
  await prisma.$transaction(async (tx) => {
    const result = await tx.linearExportRun.updateMany({
      where: { id, userId, teamId, status: { not: "cancelled" } },
      data: { status: "cancelled", finishedAt: new Date() },
    });
    if (result.count)
      await enqueueJob(
        {
          kind: "export.linear.cleanup",
          payload: { runId: id },
          maxAttempts: 20,
        },
        tx,
      );
  });
}

export async function cleanLinearExport(id: string) {
  const run = await prisma.linearExportRun.findUnique({ where: { id } });
  if (
    !run ||
    (run.status !== "cancelled" && run.expiresAt.getTime() > Date.now())
  )
    return;
  privateStore();
  // Sweep the unique prefix too. A worker may have died after uploading but before committing.
  for (const object of await listObjects(prefix(id)))
    await deleteObject(object.url);
  await prisma.linearExportPart.deleteMany({ where: { runId: id } });
  if (run.expiresAt.getTime() <= Date.now())
    await prisma.linearExportRun.deleteMany({ where: { id } });
}

async function buildPart(run: LinearExportRun, phase: ExportPhase) {
  const membership = await access(run.teamId, run.userId);
  if (membership.team.workspaceId !== run.workspaceId) throw missing();
  let limit = phase === "issues" ? 500 : 100;
  for (;;) {
    try {
      return await buildLinearExport(run.teamId, membership.team.slug, {
        includeArchived: run.includeArchived,
        origin: (process.env.AUTH_URL ?? "").replace(/\/$/, ""),
        userId: run.userId,
        access: membership,
        chunk: {
          phase,
          afterId: run.afterId,
          afterNumber: run.afterNumber,
          limit,
          number: run.nextPart,
          cutoff: run.createdAt,
        },
      });
    } catch (error) {
      if (!(error instanceof ExportPartFull) || limit === 1) throw error;
      limit = Math.max(1, Math.floor(limit / 2));
    }
  }
}

export async function processExportPart(context: JobHandlerContext) {
  const { runId, number } = context.payload;
  if (
    typeof runId !== "string" ||
    typeof number !== "number" ||
    !context.teamId
  )
    return;
  const where = {
    id: runId,
    teamId: context.teamId,
    status: { in: active },
    nextPart: number,
    expiresAt: { gt: new Date() },
  };
  const run = await prisma.linearExportRun.findFirst({ where });
  if (!run) return;
  let orphan: string | undefined;
  try {
    privateStore();
    let phase = run.phase as ExportPhase;
    let result = await buildPart(run, phase);
    // Skip empty sections, keeping one export.json even for an empty team.
    while (
      !result.summary.issues &&
      !result.documentIds.length &&
      !result.projectIds.length &&
      phase !== "projects"
    ) {
      phase = phase === "issues" ? "documents" : "projects";
      result = await buildPart({ ...run, afterId: null }, phase);
    }
    const next = result.more
      ? phase
      : phase === "issues"
        ? "documents"
        : phase === "documents"
          ? "projects"
          : null;
    const save =
      number === 1 ||
      result.summary.issues > 0 ||
      result.documentIds.length > 0 ||
      result.projectIds.length > 0;
    if (save) {
      privateStore();
      orphan = (
        await putObject(prefix(run.id) + number + ".zip", result.bytes, {
          contentType: "application/zip",
          addRandomSuffix: true,
        })
      ).url;
    }
    const url = orphan;
    const sha256 = createHash("sha256").update(result.bytes).digest("hex");
    const committed = await prisma.$transaction(async (tx) => {
      const advanced = await tx.linearExportRun.updateMany({
        where: { ...where, expiresAt: { gt: new Date() } },
        data: {
          nextPart: number + 1,
          status: next ? "running" : "completed",
          finishedAt: next ? null : new Date(),
          phase: next ?? phase,
          afterId: result.more ? result.lastId : null,
          afterNumber: result.lastNumber,
        },
      });
      if (!advanced.count) return false;
      if (url)
        await tx.linearExportPart.create({
          data: {
            runId,
            number,
            phase,
            url,
            sha256,
            size: result.bytes.length,
            summary: { ...result.summary },
            issueIds: result.issueIds,
            documentIds: result.documentIds,
            projectIds: result.projectIds,
          },
        });
      if (next) await queue(tx, run, number + 1);
      return true;
    });
    if (committed) orphan = undefined;
  } catch (error) {
    if (context.attempts >= attempts || error instanceof AuthError) {
      await prisma.linearExportRun.updateMany({
        where,
        data: {
          status: "failed",
          finishedAt: new Date(),
          error:
            error instanceof AuthError
              ? error.message
              : "Could not finish the export. Start a new export to try again.",
        },
      });
    }
    throw error;
  } finally {
    if (
      orphan &&
      !(await prisma.linearExportPart.findFirst({
        where: { runId, number, url: orphan },
        select: { id: true },
      }))
    )
      await deleteObject(orphan);
  }
}

export async function exportManifest(
  teamId: string,
  userId: string,
  runId: string,
) {
  const { team } = await access(teamId, userId);
  const run = await getLinearExport(teamId, userId, runId);
  if (run.status !== "completed") throw missing();
  const totals = {
    issues: 0,
    documents: 0,
    files: 0,
    links: 0,
    missingFiles: 0,
    bytes: 0,
  };
  const parts = run.parts.map((part) => {
    const summary = part.summary as Record<string, unknown>;
    for (const key of [
      "issues",
      "documents",
      "files",
      "links",
      "missingFiles",
    ] as const)
      totals[key] += Number(summary[key] ?? 0);
    totals.bytes += part.size;
    return { ...part, filename: `${team.slug}-linear-${part.number}.zip` };
  });
  return new Response(
    JSON.stringify(
      {
        format: "linear-export-set",
        version: 1,
        team: team.slug,
        runId,
        startedAt: run.createdAt,
        finishedAt: run.finishedAt,
        expiresAt: run.expiresAt,
        includeArchived: run.includeArchived,
        totals,
        parts,
      },
      null,
      2,
    ),
    {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition":
          'attachment; filename="linear-export-manifest.json"',
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    },
  );
}

export async function downloadLinearExport(
  teamId: string,
  userId: string,
  runId: string,
  number: number,
) {
  const membership = await access(teamId, userId);
  const part = await prisma.linearExportPart.findFirst({
    where: {
      runId,
      number,
      run: {
        userId,
        teamId,
        workspaceId: membership.team.workspaceId,
        status: "completed",
        expiresAt: { gt: new Date() },
      },
    },
  });
  if (!part) throw missing();
  const scope = await readableIssueScope(teamId, userId, membership);
  if (
    part.issueIds.length &&
    (await prisma.issue.count({
      where: {
        teamId,
        id: { in: part.issueIds },
        ...(scope ? { AND: [scope] } : {}),
      },
    })) !== part.issueIds.length
  )
    throw missing();
  if (part.documentIds.length) {
    const allowed = new Set(
      await accessibleKnowledgeDocIds(teamId, { type: "user", userId }),
    );
    if (!part.documentIds.every((id) => allowed.has(id))) throw missing();
  }
  if (
    part.projectIds.length &&
    (await prisma.project.count({
      where: { teamId, id: { in: part.projectIds } },
    })) !== part.projectIds.length
  )
    throw missing();
  const object = await openObject(part.url);
  if (!object?.ok) throw missing();
  if (
    object.headers.has("content-length") &&
    Number(object.headers.get("content-length")) !== part.size
  ) {
    await object.body?.cancel();
    throw missing();
  }
  const response = streamedObjectResponse(object, {
    fileName: `${membership.team.slug}-linear-${number}.zip`,
    download: true,
    cacheControl: "private, no-store",
  });
  response.headers.set("X-Content-SHA256", part.sha256);
  return response;
}
