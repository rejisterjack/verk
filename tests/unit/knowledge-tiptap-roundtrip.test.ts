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
  "media.md": [
    "![embed](https://www.youtube-nocookie.com/embed/abc123XYZ)",
    "![Diagram](/api/workspaces/ws-1/knowledge/pages/page-1/assets/asset-1/content?name=diagram.png)",
    "![icon](https://example.com/icon.png)",
    "![embed](https://example.com/not-a-video)",
  ],
};

describe("Tiptap ↔ Markdown round trips", () => {
  it("ships the full fixture set", () => {
    expect(fixtures).toEqual([
      "basic.md",
      "lists.md",
      "media.md",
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

  it("round-trips images with their full syntax, not just the alt text", () => {
    // The custom image node keeps `![alt](src)` intact — the old known gap
    // (images degrading to alt text) is closed. Asset images point at the
    // authorized content route, so they render for anyone who may view the page.
    const out = canonical("basic.md");

    expect(out).toContain(
      "![Diagram](/api/workspaces/ws-1/knowledge/pages/page-1/assets/asset-1/content?name=diagram.png)",
    );
  });

  it("round-trips embeds through the image token and normalizes watch URLs", () => {
    const out = canonical("media.md");

    // A YouTube watch URL becomes the privacy-friendly embeddable form.
    expect(out).toContain("![embed](https://www.youtube-nocookie.com/embed/abc123XYZ)");
    expect(out).not.toContain("watch?v=");
    // An inline image survives mid-sentence.
    expect(out).toContain("![icon](https://example.com/icon.png)");
    // The unknown-provider sentinel degrades to a plain image reference — the
    // URL stays in the Markdown even though it cannot become an iframe.
    expect(out).toContain("![embed](https://example.com/not-a-video)");
  });

  it("parses an embed into the embed node and an image into the image node", () => {
    const editor = new Editor({
      extensions: buildKnowledgeExtensions(),
      content: "![embed](https://vimeo.com/1234567)\n\n![Photo](/photo.png)",
      contentType: "markdown",
    });
    const types = editor.getJSON().content?.flatMap((block) =>
      (block.content ?? []).map((inline) => inline.type),
    );

    editor.destroy();

    expect(types).toEqual(["embed", "image"]);
  });
});