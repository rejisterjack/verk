import { beforeEach, describe, expect, it, vi } from "vitest";

import { embedUrlFor, isEmbedAlt } from "@/lib/knowledge/embeds";
import { normalizeMarkdown } from "@/lib/knowledge/markdown";

describe("embedUrlFor", () => {
  it.each([
    [
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10s",
      "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ",
      "youtube",
    ],
    [
      "https://youtu.be/dQw4w9WgXcQ",
      "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ",
      "youtube",
    ],
    [
      "https://www.youtube.com/shorts/abc123XYZ",
      "https://www.youtube-nocookie.com/embed/abc123XYZ",
      "youtube",
    ],
    [
      "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ",
      "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ",
      "youtube",
    ],
    ["https://vimeo.com/1234567", "https://player.vimeo.com/video/1234567", "vimeo"],
    ["https://player.vimeo.com/video/7654321", "https://player.vimeo.com/video/7654321", "vimeo"],
    ["https://www.loom.com/share/abc123def456", "https://www.loom.com/embed/abc123def456", "loom"],
    [
      "https://www.figma.com/file/AbC123/Design?node-id=1%3A2",
      "https://www.figma.com/embed?url=https%3A%2F%2Fwww.figma.com%2Ffile%2FAbC123%2FDesign",
      "figma",
    ],
  ])("normalizes %s to its embeddable form", (url, src, provider) => {
    expect(embedUrlFor(url)).toEqual({ src, provider });
  });

  it.each([
    "http://www.youtube.com/watch?v=dQw4w9WgXcQ",
    "https://example.com/not-a-video",
    "https://www.youtube.com/watch?v=abc",
    "not a url",
    "",
  ])("refuses %s — only https addresses of known providers become iframes", (url) => {
    expect(embedUrlFor(url)).toBeNull();
  });

  it("recognizes the markdown alt sentinel", () => {
    expect(isEmbedAlt("embed")).toBe(true);
    expect(isEmbedAlt("Embedding guide")).toBe(false);
    expect(isEmbedAlt(null)).toBe(false);
  });

  it("canonicalizes embed URLs on the way into stored Markdown, but never inside code fences", () => {
    const once = normalizeMarkdown(
      "![embed](https://www.youtube.com/watch?v=dQw4w9WgXcQ)\n\n```\n![embed](https://www.youtube.com/watch?v=dQw4w9WgXcQ)\n```\n\n![embed](https://example.com/not-a-video)\n\n![Photo](https://www.youtube.com/watch?v=dQw4w9WgXcQ)\n",
    );

    expect(once).toContain("![embed](https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ)");
    // A literal example inside a fence and a plain image stay as written;
    // the unknown provider's sentinel keeps its URL too.
    expect(once.match(/watch\?v=/g)).toHaveLength(2);
    expect(once).toContain("![embed](https://example.com/not-a-video)");
    // Idempotent: normalizing the canonical form changes nothing.
    expect(normalizeMarkdown(once)).toBe(once);
  });
});

// The fake must exist before the hoisted `vi.mock` runs.
const db = vi.hoisted(() => ({
  pageTemplate: {
    findMany: vi.fn(),
    findUnique: vi.fn(),
    create: vi.fn(),
    delete: vi.fn(),
  },
}));

vi.mock("@/lib/db", () => ({ prisma: db }));

const store = {
  findMany: db.pageTemplate.findMany as unknown as vi.Mock,
  findUnique: db.pageTemplate.findUnique as unknown as vi.Mock,
  create: db.pageTemplate.create as unknown as vi.Mock,
  delete: db.pageTemplate.delete as unknown as vi.Mock,
};

import { PAGE_TEMPLATES } from "@/lib/knowledge/templates";
import {
  createTemplate,
  deleteTemplate,
  listTemplates,
  resolveTemplate,
} from "@/lib/services/page-templates";

const row = {
  id: "tpl_1",
  workspaceId: "ws_1",
  name: "QBR",
  description: "",
  markdown: "# QBR\n",
  createdById: "user_a",
};

describe("page templates", () => {
  beforeEach(() => vi.clearAllMocks());

  it("lists the built-ins first, then the workspace's own", async () => {
    store.findMany.mockResolvedValue([row]);

    const templates = await listTemplates("ws_1");

    expect(store.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { workspaceId: "ws_1" } }),
    );
    expect(templates).toHaveLength(PAGE_TEMPLATES.length + 1);
    expect(templates[0]?.source).toBe("builtin");
    expect(templates.at(-1)).toMatchObject({ id: "tpl_1", source: "workspace" });
  });

  it("resolves built-ins by id, nothing for none, and refuses other workspaces' templates", async () => {
    expect(await resolveTemplate("ws_1", null)).toBeNull();
    expect((await resolveTemplate("ws_1", "product-brief"))?.name).toBe("Product brief");

    store.findUnique.mockResolvedValue(null);
    await expect(resolveTemplate("ws_1", "missing")).rejects.toMatchObject({ code: "NOT_FOUND" });

    store.findUnique.mockResolvedValue({ ...row, workspaceId: "ws_other" });
    await expect(resolveTemplate("ws_1", "tpl_1")).rejects.toMatchObject({ code: "NOT_FOUND" });

    store.findUnique.mockResolvedValue(row);
    expect(await resolveTemplate("ws_1", "tpl_1")).toMatchObject({ name: "QBR", markdown: "# QBR\n" });
  });

  it("saves normalized Markdown and refuses duplicate names and empty content", async () => {
    store.findUnique.mockResolvedValue(null);
    store.create.mockImplementation(async ({ data }) => data);

    const created = await createTemplate("ws_1", "user_a", {
      name: "  Spec  ",
      markdown: "# Spec\n\n\n\n",
    });

    expect(created).toMatchObject({ name: "Spec", markdown: "# Spec\n", workspaceId: "ws_1" });

    store.findUnique.mockResolvedValue({ id: "existing" });
    await expect(
      createTemplate("ws_1", "user_a", { name: "Spec", markdown: "# x" }),
    ).rejects.toMatchObject({ code: "CONFLICT", status: 409 });

    await expect(
      createTemplate("ws_1", "user_a", { name: "Empty", markdown: "   " }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("lets the author or an admin delete, and nothing else", async () => {
    await expect(deleteTemplate("ws_1", "product-brief", "user_a", "OWNER")).rejects.toMatchObject({
      code: "FORBIDDEN",
    });

    store.findUnique.mockResolvedValue(null);
    await expect(deleteTemplate("ws_1", "tpl_1", "user_a", "OWNER")).rejects.toMatchObject({
      code: "NOT_FOUND",
    });

    store.findUnique.mockResolvedValue(row);
    await expect(deleteTemplate("ws_1", "tpl_1", "user_b", "MEMBER")).rejects.toMatchObject({
      code: "FORBIDDEN",
    });

    await deleteTemplate("ws_1", "tpl_1", "user_b", "ADMIN");
    expect(store.delete).toHaveBeenCalledWith({ where: { id: "tpl_1" } });
  });
});
