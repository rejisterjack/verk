// @vitest-environment happy-dom

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { Editor } from "@tiptap/core";
import { describe, expect, it } from "vitest";

import { buildKnowledgeExtensions } from "@/lib/knowledge/editor-extensions";
import { normalizeMarkdown } from "@/lib/knowledge/markdown";

/**
 * Round-trip fixture suite for the (beta) official Tiptap Markdown extension.
 * The editor here is constructed with the exact extension set the product uses
 * (buildKnowledgeExtensions), so a serialization regression in the pinned
 * Tiptap release fails CI before users see corrupted canonical Markdown.
 */

const FIXTURES = path.resolve("tests/fixtures/markdown-roundtrip");

/** One editor round trip: canonical Markdown in → serializer out. */
function roundTrip(markdown: string): string {
  const editor = new Editor({
    extensions: buildKnowledgeExtensions(),
    content: markdown,
    contentType: "markdown",
  });
  const out = editor.getMarkdown();

  editor.destroy();

  return out;
}

function canonical(name: string): string {
  return normalizeMarkdown(
    roundTrip(normalizeMarkdown(readFileSync(path.join(FIXTURES, name), "utf8"))),
  );
}

const fixtures = readdirSync(FIXTURES)
  .filter((name) => name.endsWith(".md"))
  .sort();

/** Text-level markers each fixture must keep — robust to serializer style. */
const MARKERS: Record<string, string[]> = {
  "basic.md": [
    "# Round trip basics",
    "bold",
    "emphasis",
    "strikethrough",
    "https://example.com/docs",
    "/w/acme/knowledge/pages/page-1",
    "A blockquote spanning",
  ],
  "lists.md": ["alpha", "nested child", "first", "an open task", "a done task"],
  "table-code.md": [
    "| Name",
    "ships Friday",
    "```ts",
    "const hello",
    "inline",
  ],
  "verk-links.md": [
    "/t/acme/issues/12",
    "/t/acme/projects/proj-1",
    "/w/acme/knowledge/pages/page-9",
  ],
};

describe("Tiptap ↔ Markdown round trips", () => {
  it("ships the full fixture set", () => {
    expect(fixtures).toEqual([
      "basic.md",
      "lists.md",
      "table-code.md",
      "verk-links.md",
    ]);
  });

  it.each(fixtures)("%s round-trips to a stable canonical form", (name) => {
    const once = canonical(name);
    const twice = normalizeMarkdown(roundTrip(once));

    // Stability: re-parsing the serializer's own output cannot change it again.
    expect(twice).toBe(once);
  });

  it.each(fixtures)("%s preserves its lossless-subset content", (name) => {
    const out = canonical(name);

    for (const marker of MARKERS[name] ?? []) {
      expect(out, `missing marker: ${marker}`).toContain(marker);
    }
  });

  it("round-trips emphasis markers, not just emphasis text", () => {
    const out = canonical("basic.md");

    expect(out).toMatch(/\*\*bold\*\*/);
    expect(out).toMatch(/[*_]emphasis[*_]/);
    expect(out).toMatch(/~~strikethrough~~/);
    expect(out).toContain("---");
    expect(out).toContain("> ");
  });

  it("round-trips task-list checkboxes", () => {
    const out = canonical("lists.md");

    expect(out).toMatch(/- \[ \] an open task/);
    expect(out).toMatch(/- \[x\] a done task/);
    expect(out).toMatch(/1\. first/);
  });

  it("degrades images to their alt text (known gap: no image node in the schema)", () => {
    // StarterKit ships no image extension, so the parser keeps the alt text and
    // drops the reference; asset uploads embed authorized download URLs, which
    // are edited in source mode. If a pinned Tiptap release starts preserving
    // the full image syntax, this test is the place to tighten.
    const out = canonical("basic.md");

    expect(out).toContain("Diagram");
  });
});