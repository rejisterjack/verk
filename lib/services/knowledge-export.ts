import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";

import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/errors";
import { normalizeMarkdown } from "@/lib/knowledge/markdown";
import { sha256 } from "@/lib/utils";

/**
 * Deterministic Markdown ZIP bundles. Stable paths ({space}/{page-tree}.md), YAML
 * frontmatter, and a JSON manifest make exports reproducible: exporting the same
 * revisions twice yields byte-identical archives. Import validates paths, sizes and
 * Markdown before previewing or committing changes.
 */

export const MAX_IMPORT_BYTES = 20 * 1024 * 1024;
const MAX_IMPORT_PAGES = 500;

type ExportPage = {
  id: string;
  title: string;
  slug: string | null;
  parentId: string | null;
  body: string;
  updatedAt: Date;
  lifecycle: string;
  revision: number;
};

function frontmatter(fields: Record<string, string | number>): string {
  const lines = Object.entries(fields).map(
    ([key, value]) => `${key}: ${JSON.stringify(String(value))}`,
  );

  return `---\n${lines.join("\n")}\n---\n\n`;
}

/** Escapes a path segment and forbids traversal-shaped names. */
function safeSegment(segment: string | null | undefined): string {
  const cleaned =
    (segment ?? "").replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") ||
    "page";

  if (!cleaned || cleaned === "." || cleaned === "..") {
    throw new AuthError("Invalid path segment in export", "BAD_REQUEST", 400);
  }

  return cleaned;
}

/** Stable page-tree paths: parent slugs prefix children, collisions get suffixes. */
function buildPaths(pages: ExportPage[]): Map<string, string> {
  const byId = new Map(pages.map((page) => [page.id, page]));
  const paths = new Map<string, string>();
  const used = new Map<string, number>();
  const pathFor = (page: ExportPage, trail: string[]): string => {
    if (trail.includes(page.id)) return safeSegment(page.slug);
    const parent = page.parentId ? byId.get(page.parentId) : undefined;
    const base = parent ? `${pathFor(parent, [...trail, page.id])}/` : "";

    return `${base}${safeSegment(page.slug)}`;
  };

  for (const page of pages) {
    let path = pathFor(page, []);
    const count = (used.get(path) ?? 0) + 1;

    used.set(path, count);
    if (count > 1) path = `${path}-${count}`;
    paths.set(page.id, `${path}.md`);
  }

  return paths;
}

/**
 * One page as a standalone Markdown document, carrying the same frontmatter as
 * bundle exports (id, title, space, lifecycle, revision, hash) so a single-page
 * download re-imports exactly like a bundle page.
 */
export async function exportPageMarkdown(pageId: string): Promise<{
  filename: string;
  markdown: string;
}> {
  const page = await prisma.document.findUnique({
    where: { id: pageId },
    select: {
      id: true,
      title: true,
      slug: true,
      body: true,
      updatedAt: true,
      lifecycle: true,
      revision: true,
      approvedRevisionId: true,
      space: { select: { slug: true } },
    },
  });

  if (!page) throw new AuthError("Page not found", "NOT_FOUND", 404);
  const hash = await sha256(page.body);

  return {
    filename: `${safeSegment(page.slug ?? page.title)}.md`,
    markdown:
      frontmatter({
        id: page.id,
        title: page.title,
        space: page.space?.slug ?? "",
        lifecycle: page.lifecycle,
        revision: page.revision,
        approvedRevisionId: page.approvedRevisionId ?? "",
        updated: page.updatedAt.toISOString(),
        hash,
      }) + page.body,
  };
}

/** Exports one space (or selected pages in it) as a deterministic ZIP. */
export async function exportSpaceMarkdown(
  spaceId: string,
  pageIds?: string[],
): Promise<Uint8Array> {
  const space = await prisma.knowledgeSpace.findUnique({
    where: { id: spaceId },
    select: { id: true, slug: true, name: true, workspaceId: true },
  });

  if (!space) throw new AuthError("Space not found", "NOT_FOUND", 404);

  const pages = await prisma.document.findMany({
    where: {
      spaceId,
      archivedAt: null,
      ...(pageIds?.length ? { id: { in: pageIds } } : {}),
    },
    select: {
      id: true,
      title: true,
      slug: true,
      parentId: true,
      body: true,
      updatedAt: true,
      lifecycle: true,
      revision: true,
      approvedRevisionId: true,
      assets: {
        select: { id: true, name: true, url: true, contentType: true },
        orderBy: { id: "asc" },
      },
    },
    orderBy: { id: "asc" },
  });
  const paths = buildPaths(pages);
  const files: Record<string, Uint8Array> = {};
  const spaceDir = safeSegment(space.slug);
  const bundleIds = new Set(pages.map((page) => page.id));
  const manifestPages = [];

  // Internal links to pages inside this bundle become relative paths; links to pages
  // outside it stay absolute. Asset API refs always become relative `assets/…` paths.
  const remapLinks = (body: string, pagePath: string): string => {
    const depth = pagePath.split("/").length - 1;
    const up = "../".repeat(depth) || "./";

    return body
      .replace(
        /\/w\/[^/\s]+\/knowledge\/pages\/([a-zA-Z0-9]+)/g,
        (match, id: string) => {
          const targetPath = pages.find((p) => p.id === id)?.id;

          if (targetPath && bundleIds.has(id)) {
            const targetFile = paths.get(id)!;

            return `${up}${targetFile}`;
          }

          return match;
        },
      )
      .replace(
        /\/api\/workspaces\/[^/\s]+\/knowledge\/pages\/[^/\s]+\/assets\/([a-zA-Z0-9]+)\/content\?name=[^)\s"]+/g,
        (match, assetId: string) => {
          const asset = pages
            .flatMap((p) => p.assets.map((a) => ({ ...a, pageId: p.id })))
            .find((a) => a.id === assetId);

          return asset ? `${up}assets/${asset.id}-${asset.name}` : match;
        },
      );
  };

  for (const page of pages) {
    const pagePath = `${spaceDir}/${paths.get(page.id)}`;
    const remapped = remapLinks(page.body, pagePath);
    const hash = await sha256(page.body);

    files[pagePath] = strToU8(
      frontmatter({
        id: page.id,
        title: page.title,
        space: space.slug,
        lifecycle: page.lifecycle,
        revision: page.revision,
        approvedRevisionId: page.approvedRevisionId ?? "",
        updated: page.updatedAt.toISOString(),
        hash,
      }) + remapped,
    );
    manifestPages.push({
      id: page.id,
      title: page.title,
      path: pagePath,
      hash,
      updated: page.updatedAt.toISOString(),
      revision: page.revision,
      lifecycle: page.lifecycle,
      assets: page.assets.map((a) => ({
        id: a.id,
        name: a.name,
        contentType: a.contentType,
        path: `${spaceDir}/assets/${a.id}-${a.name}`,
      })),
    });
    // Embed asset bytes under a stable, flat directory so relative refs survive import.
    for (const asset of page.assets) {
      try {
        const res = await fetch(asset.url);

        if (res.ok) {
          files[`${spaceDir}/assets/${asset.id}-${asset.name}`] =
            new Uint8Array(await res.arrayBuffer());
        }
      } catch {
        // A missing blob must not sink the whole export; the ref stays in the Markdown.
      }
    }
  }
  const manifest = {
    format: "verk-knowledge-markdown",
    version: 2,
    space: { id: space.id, name: space.name, slug: space.slug },
    pages: manifestPages.sort((a, b) => a.path.localeCompare(b.path)),
  };

  files["manifest.json"] = strToU8(JSON.stringify(manifest, null, 2) + "\n");

  return zipSync(
    Object.fromEntries(
      Object.entries(files).sort(([a], [b]) => a.localeCompare(b)),
    ),
    { level: 6 },
  );
}

export type ImportPreview = {
  ok: boolean;
  error?: string;
  pages: Array<{
    path: string;
    title: string;
    bytes: number;
    id: string | null;
    /** Set when this bundle page already exists unchanged in the target space. */
    duplicateOf: string | null;
  }>;
  assets: number;
  duplicates: Array<{ path: string; existingId: string }>;
  warnings: string[];
};

function parseFrontmatter(markdown: string): {
  fields: Record<string, string>;
  body: string;
} {
  if (!markdown.startsWith("---\n")) return { fields: {}, body: markdown };
  const end = markdown.indexOf("\n---\n", 4);

  if (end === -1) return { fields: {}, body: markdown };
  const fields: Record<string, string> = {};

  for (const line of markdown.slice(4, end).split("\n")) {
    const idx = line.indexOf(":");

    if (idx > 0) {
      fields[line.slice(0, idx)] = line
        .slice(idx + 1)
        .trim()
        .replace(/^"|"$/g, "");
    }
  }

  return { fields, body: markdown.slice(end + 5) };
}

const emptyPreview = (
  error: string,
  warnings: string[] = [],
): ImportPreview => ({
  ok: false,
  error,
  pages: [],
  assets: 0,
  duplicates: [],
  warnings,
});

/** Validates a bundle and reports what importing it would do — including duplicates. */
export function previewMarkdownImport(
  zipBytes: Uint8Array,
  existingPages: Array<{ id: string; bodyHash: string | null }> = [],
): ImportPreview {
  if (zipBytes.length > MAX_IMPORT_BYTES) {
    return emptyPreview("Bundle exceeds 20 MB");
  }
  let entries: Record<string, Uint8Array>;

  try {
    entries = unzipSync(zipBytes);
  } catch {
    return emptyPreview("Not a valid ZIP bundle");
  }
  const pages: ImportPreview["pages"] = [];
  const duplicates: ImportPreview["duplicates"] = [];
  const warnings: string[] = [];
  const existingById = new Map(existingPages.map((p) => [p.id, p]));
  let assets = 0;

  for (const [path, bytes] of Object.entries(entries).sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    if (path === "manifest.json" || path.endsWith("/")) continue;
    if (path.startsWith("/") || path.split("/").includes("..")) {
      return emptyPreview(`Unsafe path in bundle: ${path}`, warnings);
    }
    // Asset entries ride along under an assets/ directory; counted, not parsed.
    if (path.split("/").includes("assets")) {
      if (bytes.length > 10 * 1024 * 1024) {
        return emptyPreview(`Asset too large: ${path}`, warnings);
      }
      assets += 1;
      continue;
    }
    if (!path.endsWith(".md")) {
      return emptyPreview(`Only Markdown files are allowed: ${path}`, warnings);
    }
    if (bytes.length > 500_000) {
      return emptyPreview(`File too large: ${path}`, warnings);
    }
    const { fields, body } = parseFrontmatter(strFromU8(bytes));
    const id = fields.id || null;
    let duplicateOf: string | null = null;

    if (id) {
      const existing = existingById.get(id);

      if (existing) {
        // Deterministic duplicates: same id AND same content → skip. Same id but
        // changed content still imports (as a fresh page), with a warning.
        if (existing.bodyHash === fields.hash) {
          duplicateOf = existing.id;
          duplicates.push({ path, existingId: existing.id });
        } else {
          warnings.push(
            `${path}: id matches an existing page but its content changed — importing as a new page`,
          );
        }
      }
    } else {
      warnings.push(`${path}: no id in frontmatter — importing as a new page`);
    }

    pages.push({
      path,
      title: (fields.title ?? path).slice(0, 160),
      bytes: body.length,
      id,
      duplicateOf,
    });
  }
  if (pages.length === 0 && assets === 0) {
    return emptyPreview("Bundle contains no Markdown pages", warnings);
  }
  if (pages.length > MAX_IMPORT_PAGES) {
    return emptyPreview(`Bundle exceeds ${MAX_IMPORT_PAGES} pages`, warnings);
  }

  return { ok: true, pages, assets, duplicates, warnings };
}

/**
 * Imports a validated bundle into a space as new pages (drafts). Pages whose id and
 * content hash match an existing page are skipped — deterministic, re-runnable imports.
 */
export async function importMarkdownBundle(
  spaceId: string,
  zipBytes: Uint8Array,
  createPage: (input: {
    spaceId: string;
    title: string;
    body: string;
    source: "IMPORT";
  }) => Promise<unknown>,
  existingPages: Array<{ id: string; bodyHash: string | null }> = [],
): Promise<{ created: number; skipped: number }> {
  const preview = previewMarkdownImport(zipBytes, existingPages);

  if (!preview.ok) {
    throw new AuthError(preview.error ?? "Invalid bundle", "BAD_REQUEST", 400);
  }
  const duplicatePaths = new Set(preview.duplicates.map((d) => d.path));
  const entries = unzipSync(zipBytes);
  let created = 0;
  let skipped = 0;

  for (const [path, bytes] of Object.entries(entries).sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    if (path === "manifest.json" || path.endsWith("/")) continue;
    if (path.split("/").includes("assets")) continue;
    if (duplicatePaths.has(path)) {
      skipped += 1;
      continue;
    }

    const { fields, body } = parseFrontmatter(strFromU8(bytes));

    await createPage({
      spaceId,
      title: (fields.title ?? path).slice(0, 160),
      body: normalizeMarkdown(body),
      source: "IMPORT",
    });
    created += 1;
  }

  return { created, skipped };
}
