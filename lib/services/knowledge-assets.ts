import { del, list, put } from "@vercel/blob";

import { contentMatchesType, sanitizeFileName } from "@/lib/attachment-files";
import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/errors";
import { sha256 } from "@/lib/utils";
import { emitDomainEvent } from "@/lib/services/domain-events";
import {
  requireDocumentCapability,
  type PolicyPrincipal,
} from "@/lib/services/knowledge-policy";

/**
 * Private document assets. Bytes live in object storage; the raw URL never leaves the
 * database — pages reference the authorized download endpoint, and exports rewrite
 * those references to stable relative paths. Uploads validate the MIME signature against
 * the claimed type, cap sizes, and authorize through the knowledge policy.
 */

export const MAX_ASSET_BYTES = 10 * 1024 * 1024;
export const MAX_ASSETS_PER_PAGE = 50;

const ALLOWED_ASSET_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "application/pdf",
  "text/plain",
  "text/markdown",
  "text/csv",
  "application/json",
  "application/zip",
  "video/mp4",
  "audio/mpeg",
]);

/** The stable, authorized Markdown reference for an asset. */
export function assetMarkdownPath(
  workspaceId: string,
  pageId: string,
  assetId: string,
  name: string,
): string {
  return `/api/workspaces/${workspaceId}/knowledge/pages/${pageId}/assets/${assetId}/content?name=${encodeURIComponent(name)}`;
}

export function assertAssetFile(file: { size: number; type: string }) {
  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    throw new AuthError(
      "Document assets need BLOB_READ_WRITE_TOKEN. Add a Vercel Blob token to enable uploads.",
      "BAD_REQUEST",
      400,
    );
  }
  if (file.size > MAX_ASSET_BYTES) {
    throw new AuthError("Asset must be 10 MB or smaller", "BAD_REQUEST", 400);
  }
  const type = file.type || "application/octet-stream";

  if (!ALLOWED_ASSET_TYPES.has(type)) {
    throw new AuthError("That file type is not allowed", "BAD_REQUEST", 400);
  }
}

export async function listDocumentAssets(
  pageId: string,
  principal: PolicyPrincipal,
) {
  await requireDocumentCapability(pageId, principal, "VIEW");

  return prisma.documentAsset.findMany({
    where: { documentId: pageId },
    select: {
      id: true,
      name: true,
      contentType: true,
      size: true,
      createdAt: true,
      createdById: true,
    },
    orderBy: { createdAt: "desc" },
  });
}

export async function createDocumentAsset(
  userId: string,
  principal: PolicyPrincipal,
  pageId: string,
  file: File,
) {
  await requireDocumentCapability(pageId, principal, "EDIT");
  const page = await prisma.document.findUnique({
    where: { id: pageId },
    select: {
      id: true,
      teamId: true,
      workspaceId: true,
      archivedAt: true,
      _count: { select: { assets: true } },
    },
  });

  if (!page) throw new AuthError("Document not found", "NOT_FOUND", 404);
  if (page.archivedAt) {
    throw new AuthError("This page is archived", "BAD_REQUEST", 400);
  }
  if (page._count.assets >= MAX_ASSETS_PER_PAGE) {
    throw new AuthError(
      `A page can have up to ${MAX_ASSETS_PER_PAGE} assets`,
      "LIMIT",
      409,
    );
  }
  assertAssetFile(file);

  const claimed = file.type || "application/octet-stream";
  const bytes = new Uint8Array(await file.arrayBuffer());
  const head = bytes.slice(0, 16);

  // The browser-reported type is only a claim: check the bytes agree with it.
  if (!contentMatchesType(claimed, head)) {
    throw new AuthError(
      "The file's contents do not match its type",
      "BAD_REQUEST",
      400,
    );
  }
  const name = sanitizeFileName(file.name);
  const contentHash = await sha256(
    Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join(""),
  );
  const blob = await put(
    `verk-assets/${page.workspaceId ?? "ws"}/${pageId}/${name}`,
    file,
    {
      access: "public",
      addRandomSuffix: true,
      token: process.env.BLOB_READ_WRITE_TOKEN,
    },
  );
  const asset = await prisma.documentAsset.create({
    data: {
      documentId: pageId,
      workspaceId: page.workspaceId,
      name,
      contentType: claimed,
      size: file.size,
      url: blob.url,
      contentHash,
      createdById: userId,
    },
    select: {
      id: true,
      name: true,
      contentType: true,
      size: true,
      createdAt: true,
    },
  });

  await emitDomainEvent(
    {
      teamId: page.teamId,
      type: "knowledge.asset.created",
      actorId: userId,
      resourceType: "document",
      resourceId: pageId,
      payload: { assetId: asset.id, name },
    },
    { bestEffort: true },
  );

  return asset;
}

/** Authorized redirect target for the stored bytes. The raw URL never rides in JSON. */
export async function resolveDocumentAsset(
  assetId: string,
  principal: PolicyPrincipal,
) {
  const asset = await prisma.documentAsset.findUnique({
    where: { id: assetId },
    select: {
      id: true,
      url: true,
      name: true,
      contentType: true,
      documentId: true,
    },
  });

  if (!asset) throw new AuthError("Asset not found", "NOT_FOUND", 404);
  await requireDocumentCapability(asset.documentId, principal, "VIEW");

  return asset;
}

export async function deleteDocumentAsset(
  userId: string,
  principal: PolicyPrincipal,
  assetId: string,
) {
  const asset = await prisma.documentAsset.findUnique({
    where: { id: assetId },
    select: {
      id: true,
      url: true,
      name: true,
      createdById: true,
      documentId: true,
      document: { select: { teamId: true } },
    },
  });

  if (!asset) throw new AuthError("Asset not found", "NOT_FOUND", 404);
  const access = await requireDocumentCapability(
    asset.documentId,
    principal,
    "EDIT",
  );

  // The uploader or a MANAGE holder may remove an asset.
  if (asset.createdById !== userId && access.capability !== "MANAGE") {
    throw new AuthError(
      "Only the uploader or a manager can delete this asset",
      "FORBIDDEN",
      403,
    );
  }
  if (process.env.BLOB_READ_WRITE_TOKEN) {
    await del(asset.url, { token: process.env.BLOB_READ_WRITE_TOKEN }).catch(
      () => undefined,
    );
  }
  await prisma.documentAsset.delete({ where: { id: asset.id } });
  await emitDomainEvent(
    {
      teamId: asset.document.teamId,
      type: "knowledge.asset.deleted",
      actorId: userId,
      resourceType: "document",
      resourceId: asset.documentId,
      payload: { assetId: asset.id, name: asset.name },
    },
    { bestEffort: true },
  );
}

/**
 * Storage-side orphan sweep. Asset rows cascade with their page, so what leaks is the
 * blob itself when a delete failed mid-flight. Blobs live under
 * `verk-assets/{workspace}/{page}/…`; a blob whose page id no longer exists is an
 * orphan. Best-effort: a listing failure is reported, never thrown.
 */
export async function cleanupOrphanAssets(): Promise<number> {
  if (!process.env.BLOB_READ_WRITE_TOKEN) return 0;
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  let removed = 0;
  let cursor: string | undefined;

  try {
    do {
      const page = await list({ prefix: "verk-assets/", token, cursor });

      for (const blob of page.blobs) {
        // Path shape: verk-assets/{workspaceId}/{pageId}/{random-suffix-name}
        const pageId = blob.pathname.split("/")[2];

        if (!pageId) continue;
        const live = await prisma.document.findUnique({
          where: { id: pageId },
          select: { id: true },
        });

        if (!live) {
          await del(blob.url, { token }).catch(() => undefined);
          removed += 1;
        }
      }
      cursor = page.cursor;
    } while (cursor);
  } catch {
    return removed;
  }

  return removed;
}
