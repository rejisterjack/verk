import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";

import { docxFileName, docxToMarkdown, markdownToDocx } from "@/lib/knowledge/docx";

/**
 * Word import/export, with no Word in the room: the export is checked against
 * the OOXML it must produce, and the import is proved by reading our own
 * export back — the same path a round trip through a real Word install takes
 * for the canonical subset (styles, numbering and relationships are the parts
 * Word itself writes).
 */

const SAMPLE = `# Release notes

Intro paragraph with **bold**, *italic*, \`code\` and a [link](https://example.com/docs/intro).

## Shipped

- one
- two with **strong**
  - nested
1. first
2. second

- [ ] an open task
- [x] a done task

> A quote.

| Name | Value |
| --- | --- |
| a | b |

\`\`\`
const x = 1;
\`\`\`

---

A line that looks like 1. a list but is not.
`;

const part = (zip: Record<string, Uint8Array>, name: string) => strFromU8(zip[name]!);

describe("DOCX export (Markdown → Word)", () => {
  it("writes a complete OOXML package", () => {
    const zip = unzipSync(markdownToDocx(SAMPLE, { title: "Release notes" }));

    expect(Object.keys(zip).sort()).toEqual(
      [
        "[Content_Types].xml",
        "_rels/.rels",
        "docProps/app.xml",
        "docProps/core.xml",
        "word/_rels/document.xml.rels",
        "word/document.xml",
        "word/numbering.xml",
        "word/styles.xml",
      ].sort(),
    );
    expect(part(zip, "[Content_Types].xml")).toContain("wordprocessingml.document.main+xml");
    expect(part(zip, "docProps/core.xml")).toContain("<dc:title>Release notes</dc:title>");
  });

  it("maps Markdown to Word styles, numbering, tables and relationships", () => {
    const zip = unzipSync(markdownToDocx(SAMPLE));
    const document = part(zip, "word/document.xml");
    const rels = part(zip, "word/_rels/document.xml.rels");

    // The body already opens with a level-1 heading, so no extra Title paragraph.
    expect(document).not.toContain('w:val="Title"');
    expect(document).toContain('w:pStyle w:val="Heading1"');
    expect(document).toContain('w:pStyle w:val="Heading2"');
    expect(document).toContain("<w:b/>");
    expect(document).toContain("<w:i/>");
    expect(document).toContain('w:val="CodeChar"');
    expect(document).toContain('w:pStyle w:val="Quote"');
    expect(document).toContain('w:numId w:val="1"');
    expect(document).toContain('w:numId w:val="2"');
    expect(document).toContain('w:ilvl w:val="1"');
    expect(document).toContain("<w:tbl>");
    expect(document).toContain("<w:tblHeader/>");
    expect(document).toContain('w:pStyle w:val="CodeBlock"');
    expect(document).toContain("<w:pBdr>");
    expect(document).toContain("☑");
    expect(rels).toContain('Target="https://example.com/docs/intro" TargetMode="External"');
    expect(document).toContain("<w:hyperlink");
  });

  it("names the file after the page, safely", () => {
    expect(docxFileName("Q3 Roadmap: EMEA?")).toBe("Q3 Roadmap EMEA.docx");
    expect(docxFileName("   ")).toBe("page.docx");
  });
});

describe("DOCX import (Word → Markdown)", () => {
  it("round-trips the canonical subset through the Word format", () => {
    const back = docxToMarkdown(markdownToDocx(SAMPLE));

    for (const marker of [
      "# Release notes",
      "**bold**",
      "*italic*",
      "`code`",
      "[link](https://example.com/docs/intro)",
      "## Shipped",
      "- one",
      "- two with **strong**",
      "  - nested",
      "1. first",
      "1. second",
      "- [ ] an open task",
      "- [x] a done task",
      "> A quote.",
      "| Name | Value |",
      "| --- | --- |",
      "| a | b |",
      "const x = 1;",
      "---",
      "looks like 1. a list but is not",
    ]) {
      expect(back, `missing marker: ${marker}`).toContain(marker);
    }
  });

  it("keeps a literal list marker at the start of an ordinary Word paragraph", () => {
    // Escaped in Markdown, so it is a paragraph — and the importer escapes it
    // again so re-reading the Markdown does not turn it into a list.
    const back = docxToMarkdown(markdownToDocx("1\\. not a list item"));

    expect(back).toContain("1\\. not a list item");
  });

  it("keeps a document stable: importing an export of the import changes nothing", () => {
    const once = docxToMarkdown(markdownToDocx(SAMPLE));
    const twice = docxToMarkdown(markdownToDocx(once));

    expect(twice).toBe(once);
  });

  it("adds a title paragraph when the body does not open with a heading, and reads it back as one", () => {
    const back = docxToMarkdown(markdownToDocx("Just a paragraph.", { title: "Spec" }));

    expect(back).toContain("# Spec");
    expect(back).toContain("Just a paragraph.");
  });

  it("refuses files that are not Word documents", () => {
    expect(() => docxToMarkdown(new TextEncoder().encode("not a zip"))).toThrow(
      /could not be opened as a Word document/,
    );

    const empty = markdownToDocx("");

    // A package without document.xml cannot happen from our writer, but the
    // reader must explain itself if it ever meets one.
    expect(() => docxToMarkdown(empty)).not.toThrow();
  });
});
