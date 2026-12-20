import type { Prisma } from "@/lib/generated/prisma/client";

import {
  contentMatchesType,
  MAX_ATTACHMENTS_PER_ISSUE,
  sanitizeFileName,
} from "@/lib/attachment-files";
import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/errors";
import { deleteObject, putObject } from "@/lib/object-storage";
import { assertAttachmentFile } from "@/lib/services/attachments";

/** An upload nobody attached to an issue is swept after this long. */
export const PENDING_UPLOAD_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_PENDING_PER_USER = 50;

export function parseAttachmentIds(input: unknown): string[] {
  if (!Array.isArray(input)) return [];

  return [
    ...new Set(
      input.filter(
        (id): id is string => typeof id === "string" && id.length > 0,
      ),
    ),
  ];
}

/**
 * Stores a file uploaded from the composer before its issue exists, so a pasted
 * picture can be referenced by the description at once. Same rules as a finished
 * attachment (type, size, bytes matching the claimed type); a cap per person stops
 * abandoned uploads from piling up.
 */
export async function createPendingUpload(
  teamId: string,
  userId: string,
  file: File,
) {
  assertAttachmentFile(file);

  const claimed = file.type || "application/octet-stream";
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());

  // The browser-reported type is only a claim: check the bytes agree with it.
  if (!contentMatchesType(claimed, head)) {
    throw new AuthError(
      "The file's contents do not match its type",
      "BAD_REQUEST",
      400,
    );
  }
  const count = await prisma.pendingUpload.count({ where: { teamId, userId } });

  if (count >= MAX_PENDING_PER_USER) {
    throw new AuthError(
      `You can keep up to ${MAX_PENDING_PER_USER} unsaved uploads. Create the issue or remove some files first.`,
      "LIMIT",
      409,
    );
  }
  const name = sanitizeFileName(file.name);
  const stored = await putObject(`verk/${teamId}/pending/${userId}/${name}`, file, {
    addRandomSuffix: true,
  });

  return prisma.pendingUpload.create({
    data: {
      teamId,
      userId,
      url: stored.url,
      name,
      size: file.size,
      contentType: claimed,
    },
  });
}

/**
 * Turns the uploader's pending uploads into the new issue's attachments, inside
 * the create transaction. Only that person's uploads link, and every requested
 * one must still exist — a file that was swept is refused, not silently skipped.
 */
export async function linkPendingUploads(
  tx: Prisma.TransactionClient,
  teamId: string,
  issueId: string,
  userId: string,
  attachmentIds: unknown,
) {
  const requested = parseAttachmentIds(attachmentIds);

  if (!requested.length) return;

  if (requested.length > MAX_ATTACHMENTS_PER_ISSUE) {
    throw new AuthError(
      `An issue can have up to ${MAX_ATTACHMENTS_PER_ISSUE} attachments`,
      "BAD_REQUEST",
      400,
    );
  }
  const rows = await tx.pendingUpload.findMany({
    where: { id: { in: requested }, teamId, userId },
  });

  if (rows.length !== requested.length) {
    throw new AuthError(
      "An uploaded file is no longer available. Attach it again.",
      "BAD_REQUEST",
      400,
    );
  }
  await tx.attachment.createMany({
    data: rows.map((row) => ({
      issueId,
      url: row.url,
      name: row.name,
      size: row.size,
      contentType: row.contentType,
      createdById: userId,
    })),
  });
  await tx.pendingUpload.deleteMany({ where: { id: { in: requested } } });
}

/** Deletes uploads older than the TTL and their objects. Returns how many went. */
export async function sweepPendingUploads(now = new Date()) {
  const cutoff = new Date(now.getTime() - PENDING_UPLOAD_TTL_MS);
  const rows = await prisma.pendingUpload.findMany({
    where: { createdAt: { lt: cutoff } },
    take: 200,
  });

  if (!rows.length) return 0;
  await Promise.all(
    rows.map((row) => deleteObject(row.url).catch(() => null)),
  );
  await prisma.pendingUpload.deleteMany({
    where: { id: { in: rows.map((row) => row.id) } },
  });

  return rows.length;
}
