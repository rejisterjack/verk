import { z } from "zod";

import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/errors";
import {
  MAX_MARKDOWN_BYTES,
  normalizeMarkdown,
} from "@/lib/knowledge/markdown";
import { PAGE_TEMPLATES, type PageTemplate } from "@/lib/knowledge/templates";

/**
 * Workspace page templates. Built-in templates are static (`lib/knowledge/templates`);
 * a workspace's own live in `PageTemplate` rows. Both produce editable Markdown —
 * a page created from either is an ordinary draft, never a locked structure.
 */

export type TemplateOption = PageTemplate & { source: "builtin" | "workspace" };

const templateSchema = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(200).default(""),
  markdown: z.string().min(1).max(MAX_MARKDOWN_BYTES),
});

const isBuiltin = (id: string) =>
  PAGE_TEMPLATES.some((template) => template.id === id);

const builtin = (template: PageTemplate): TemplateOption => ({
  ...template,
  source: "builtin",
});

const stored = (row: {
  id: string;
  name: string;
  description: string;
  markdown: string;
}): TemplateOption => ({
  id: row.id,
  name: row.name,
  description: row.description,
  markdown: row.markdown,
  source: "workspace",
});

/** Built-in templates first, then the workspace's own, alphabetically. */
export async function listTemplates(
  workspaceId: string,
): Promise<TemplateOption[]> {
  const rows = await prisma.pageTemplate.findMany({
    where: { workspaceId },
    orderBy: { name: "asc" },
    select: { id: true, name: true, description: true, markdown: true },
  });

  return [...PAGE_TEMPLATES.map(builtin), ...rows.map(stored)];
}

/**
 * The template a new page starts from: a built-in by id, or one of the
 * workspace's own. A template from another workspace answers 404 — the same
 * as one that does not exist.
 */
export async function resolveTemplate(
  workspaceId: string,
  id: string | null | undefined,
): Promise<PageTemplate | null> {
  if (!id) return null;
  if (isBuiltin(id))
    return PAGE_TEMPLATES.find((template) => template.id === id) ?? null;

  const row = await prisma.pageTemplate.findUnique({ where: { id } });

  if (!row || row.workspaceId !== workspaceId) {
    throw new AuthError("Template not found", "NOT_FOUND", 404);
  }

  return {
    id: row.id,
    name: row.name,
    description: row.description,
    markdown: row.markdown,
  };
}

/** Save a workspace template. Any workspace member can; names are unique per workspace. */
export async function createTemplate(
  workspaceId: string,
  userId: string,
  input: unknown,
) {
  const data = templateSchema.parse(input);
  const markdown = normalizeMarkdown(data.markdown);

  if (!markdown.trim()) {
    throw new AuthError("A template needs some content", "BAD_REQUEST", 400);
  }
  const taken = await prisma.pageTemplate.findUnique({
    where: { workspaceId_name: { workspaceId, name: data.name } },
    select: { id: true },
  });

  if (taken) {
    throw new AuthError(
      "A template with that name already exists",
      "CONFLICT",
      409,
    );
  }

  return prisma.pageTemplate.create({
    data: {
      workspaceId,
      name: data.name,
      description: data.description,
      markdown,
      createdById: userId,
    },
    select: { id: true, name: true, description: true, markdown: true },
  });
}

/** Remove a workspace template. Its author or a workspace admin can; built-ins cannot. */
export async function deleteTemplate(
  workspaceId: string,
  templateId: string,
  userId: string,
  role: string,
) {
  if (isBuiltin(templateId)) {
    throw new AuthError(
      "Built-in templates cannot be deleted",
      "FORBIDDEN",
      403,
    );
  }
  const row = await prisma.pageTemplate.findUnique({
    where: { id: templateId },
  });

  if (!row || row.workspaceId !== workspaceId) {
    throw new AuthError("Template not found", "NOT_FOUND", 404);
  }
  if (row.createdById !== userId && role !== "ADMIN" && role !== "OWNER") {
    throw new AuthError(
      "Only the author or a workspace admin can delete this template",
      "FORBIDDEN",
      403,
    );
  }
  await prisma.pageTemplate.delete({ where: { id: templateId } });
}
