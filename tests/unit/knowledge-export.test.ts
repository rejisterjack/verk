import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";

import {
  importMarkdownBundle,
  previewMarkdownImport,
} from "@/lib/services/knowledge-export";
import { PAGE_TEMPLATES, findPageTemplate } from "@/lib/knowledge/templates";

function bundle(files: Record<string, string>): Uint8Array {
  return zipSync(
    Object.fromEntries(
      Object.entries(files).map(([path, text]) => [path, strToU8(text)]),
    ),
    { level: 6 },
  );
}

const PAGE = `---\ntitle: "Imported page"\n---\n\n# Imported\n\nBody.\n`;

describe("previewMarkdownImport", () => {
  it("accepts a valid bundle and reads frontmatter titles", () => {
    const preview = previewMarkdownImport(
      bundle({
        "manifest.json": "{}",
        "space/page.md": PAGE,
      }),
    );

    expect(preview.ok).toBe(true);
    expect(preview.pages).toEqual([
      {
        path: "space/page.md",
        title: "Imported page",
        bytes: expect.any(Number),
        id: null,
        duplicateOf: null,
      },
    ]);
    expect(preview.warnings).toEqual([
      "space/page.md: no id in frontmatter — importing as a new page",
    ]);
  });

  it("counts asset entries without treating them as pages", () => {
    const preview = previewMarkdownImport(
      bundle({
        "manifest.json": "{}",
        "space/page.md": PAGE,
        "space/assets/asset-1-logo.png": "pngbytes",
      }),
    );

    expect(preview.ok).toBe(true);
    expect(preview.assets).toBe(1);
    expect(preview.pages).toHaveLength(1);
  });

  it("flags same-id same-hash pages as duplicates and diverged content as a warning", async () => {
    const { sha256 } = await import("@/lib/utils");
    const body = "# Same\n\nBody.\n";
    const hash = await sha256(body);
    const page = `---\nid: "page-1"\nhash: "${hash}"\ntitle: "Same"\n---\n\n${body}`;
    const diverged = `---\nid: "page-2"\nhash: "stale"\ntitle: "Changed"\n---\n\n# Different\n`;
    const preview = previewMarkdownImport(
      bundle({
        "manifest.json": "{}",
        "space/same.md": page,
        "space/changed.md": diverged,
      }),
      [
        { id: "page-1", bodyHash: hash },
        { id: "page-2", bodyHash: "different-hash" },
      ],
    );

    expect(preview.ok).toBe(true);
    expect(preview.duplicates).toEqual([
      { path: "space/same.md", existingId: "page-1" },
    ]);
    expect(preview.warnings.join("\n")).toMatch(/content changed/);
  });

  it("rejects path traversal", () => {
    const preview = previewMarkdownImport(
      bundle({ "../evil.md": "# nope\n" }),
    );

    expect(preview.ok).toBe(false);
    expect(preview.error).toMatch(/Unsafe path/);
  });

  it("rejects non-markdown files", () => {
    const preview = previewMarkdownImport(
      bundle({ "run.sh": "rm -rf /\n" }),
    );

    expect(preview.ok).toBe(false);
    expect(preview.error).toMatch(/Only Markdown/);
  });

  it("rejects non-zip payloads", () => {
    expect(previewMarkdownImport(strToU8("definitely not a zip")).ok).toBe(false);
  });

  it("rejects empty bundles", () => {
    expect(previewMarkdownImport(bundle({ "manifest.json": "{}" })).ok).toBe(
      false,
    );
  });
});

describe("importMarkdownBundle", () => {
  it("creates one page per markdown file, sorted by path", async () => {
    const created: string[] = [];
    const result = await importMarkdownBundle(
      "space-1",
      bundle({
        "space/b.md": "---\ntitle: \"B\"\n---\nsecond",
        "space/a.md": "---\ntitle: \"A\"\n---\nfirst",
        "manifest.json": "{}",
      }),
      async (input) => {
        created.push(`${input.title}:${input.body.trim()}`);
      },
    );

    expect(result.created).toBe(2);
    expect(created).toEqual(["A:first", "B:second"]);
  });

  it("throws on an invalid bundle without creating anything", async () => {
    let created = 0;

    await expect(
      importMarkdownBundle(
        "space-1",
        bundle({ "evil.txt": "nope" }),
        async () => {
          created += 1;
        },
      ),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(created).toBe(0);
  });

  it("skips duplicates deterministically and re-importing is a no-op", async () => {
    const { sha256 } = await import("@/lib/utils");
    const body = "# Once\n\nonly.\n";
    const hash = await sha256(body);
    const zip = bundle({
      "space/once.md": `---\nid: "page-9"\nhash: "${hash}"\ntitle: "Once"\n---\n\n${body}`,
      "manifest.json": "{}",
    });
    const created: string[] = [];
    const first = await importMarkdownBundle("space-1", zip, async (input) => {
      created.push(input.title);
    });

    expect(first.created).toBe(1);

    const second = await importMarkdownBundle(
      "space-1",
      zip,
      async () => {
        created.push("should-not-run");
      },
      [{ id: "page-9", bodyHash: hash }],
    );

    expect(second).toEqual({ created: 0, skipped: 1 });
    expect(created).toEqual(["Once"]);
  });
});

describe("round-trip: export zip shape feeds import", () => {
  it("zips and unzips deterministically", () => {
    const first = bundle({ "s/a.md": PAGE });
    const second = bundle({ "s/a.md": PAGE });

    expect(Buffer.from(first).equals(Buffer.from(second))).toBe(true);
    expect(strFromU8(unzipSync(first)["s/a.md"]!)).toBe(PAGE);
  });
});

describe("page templates", () => {
  it("ship the spec'd set with normalized markdown", () => {
    expect(PAGE_TEMPLATES.map((t) => t.id)).toEqual([
      "product-brief",
      "feature-spec",
      "rfc",
      "adr",
      "runbook",
      "meeting-notes",
      "release-notes",
      "agent-instructions",
    ]);
    for (const t of PAGE_TEMPLATES) {
      expect(t.markdown.length).toBeGreaterThan(0);
      expect(t.markdown.endsWith("\n")).toBe(true);
    }
    expect(findPageTemplate("rfc")?.name).toBe("RFC");
    expect(findPageTemplate("nope")).toBeNull();
  });
});
