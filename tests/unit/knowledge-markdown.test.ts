import { describe, expect, it } from "vitest";

import {
  countWords,
  extractHeadings,
  extractPageReferences,
  isNormalizedMarkdown,
  normalizeMarkdown,
  slugifyPageSlug,
  uniquePageSlug,
} from "@/lib/knowledge/markdown";

/**
 * Round-trip fixtures: normalization is the canonical form, so it must be idempotent
 * (the property the Tiptap Markdown extension's beta status makes worth guarding).
 */
const FIXTURES: Array<{ name: string; input: string; expected: string }> = [
  {
    name: "CRLF and lone CR become LF",
    input: "# Title\r\n\r\nBody line.\rNext.",
    expected: "# Title\n\nBody line.\nNext.\n",
  },
  {
    name: "trailing whitespace stripped, hard breaks kept",
    input: "line one   \nline two  \nline three\t\n",
    expected: "line one  \nline two  \nline three\n",
  },
  {
    name: "blank runs collapse to one blank line",
    input: "a\n\n\n\n\nb\n\n\n",
    expected: "a\n\nb\n",
  },
  {
    name: "leading blanks removed, single trailing newline",
    input: "\n\n\n# Hi\n\n\n",
    expected: "# Hi\n",
  },
  {
    name: "code fences keep interior whitespace and tabs",
    input: "# H\n\n```ts\n\tconst a = 1;   \n\t\tconst b = 2;\n```\n",
    expected: "# H\n\n```ts\n\tconst a = 1;   \n\t\tconst b = 2;\n```\n",
  },
  {
    name: "tilde fences are respected too",
    input: "~~~\nnot  \ta  heading\n~~~\n",
    expected: "~~~\nnot  \ta  heading\n~~~\n",
  },
  {
    name: "leading tabs become two spaces outside fences",
    input: "\t- item\n\t\t- nested\n",
    expected: "  - item\n    - nested\n",
  },
  {
    name: "empty and whitespace-only bodies become empty",
    input: "  \n\t\n   \n",
    expected: "",
  },
  {
    name: "NUL bytes are dropped",
    input: "a\0b\n",
    expected: "ab\n",
  },
  {
    name: "GFM table survives untouched",
    input: "| a | b |\n| - | - |\n| 1 | 2 |\n",
    expected: "| a | b |\n| - | - |\n| 1 | 2 |\n",
  },
  {
    name: "task lists keep their checked state",
    input: "- [ ] todo\n- [x] done\n",
    expected: "- [ ] todo\n- [x] done\n",
  },
  {
    name: "nested ordered and unordered lists keep indentation",
    input: "1. one\n   1. sub\n   - bullet\n2. two\n",
    expected: "1. one\n   1. sub\n   - bullet\n2. two\n",
  },
  {
    name: "links and @mentions survive byte-for-byte",
    input:
      "Ping @jane.doe — see [spec](https://example.com/a) and [internal](/w/acme/knowledge/pages/page1).\n",
    expected:
      "Ping @jane.doe — see [spec](https://example.com/a) and [internal](/w/acme/knowledge/pages/page1).\n",
  },
  {
    name: "inline code, bold, italics and strikethrough keep their markers",
    input: "Some `code`, **bold**, *italic*, ~~struck~~ text.\n",
    expected: "Some `code`, **bold**, *italic*, ~~struck~~ text.\n",
  },
  {
    name: "unsupported HTML blocks pass through unchanged for source mode",
    input: "<details>\n<summary>More</summary>\nHidden body.\n</details>\n",
    expected: "<details>\n<summary>More</summary>\nHidden body.\n</details>\n",
  },
  {
    name: "footnotes pass through unchanged",
    input: "Claim.[^1]\n\n[^1]: The source.\n",
    expected: "Claim.[^1]\n\n[^1]: The source.\n",
  },
];

describe("normalizeMarkdown", () => {
  for (const fixture of FIXTURES) {
    it(fixture.name, () => {
      const once = normalizeMarkdown(fixture.input);

      expect(once).toBe(fixture.expected);
      // Idempotent: a second pass changes nothing.
      expect(normalizeMarkdown(once)).toBe(once);
      expect(isNormalizedMarkdown(once)).toBe(true);
    });
  }

  it("is idempotent for an already-canonical document", () => {
    const canonical =
      "# Spec\n\nIntro with [link](https://example.com).\n\n## Goals\n\n- one\n- two\n";

    expect(normalizeMarkdown(canonical)).toBe(canonical);
  });
});

describe("slugifyPageSlug", () => {
  it("turns titles into path segments", () => {
    expect(slugifyPageSlug("Discovery Phase!")).toBe("discovery-phase");
    expect(slugifyPageSlug("  --Runbook:  Prod  ")).toBe("runbook-prod");
    expect(slugifyPageSlug("café módem")).toBe("cafe-modem");
    expect(slugifyPageSlug("___")).toBe("page");
    expect(slugifyPageSlug("")).toBe("page");
    expect(slugifyPageSlug("a".repeat(100))).toHaveLength(64);
  });
});

describe("uniquePageSlug", () => {
  it("appends a counter only on collision", () => {
    expect(uniquePageSlug("spec", ["other"])).toBe("spec");
    expect(uniquePageSlug("spec", ["spec"])).toBe("spec-2");
    expect(uniquePageSlug("spec", ["spec", "spec-2"])).toBe("spec-3");
  });
});

describe("extractHeadings", () => {
  it("finds ATX headings and skips fenced code", () => {
    const md = [
      "# One",
      "## Two ###",
      "```md",
      "# not a heading",
      "```",
      "### Three",
      "~~~",
      "## also not",
      "~~~",
      "#### Four",
    ].join("\n");

    expect(extractHeadings(md)).toEqual([
      { level: 1, text: "One" },
      { level: 2, text: "Two" },
      { level: 3, text: "Three" },
      { level: 4, text: "Four" },
    ]);
  });
});

describe("countWords / extractPageReferences", () => {
  it("counts words outside code fences", () => {
    expect(countWords("one two three\n\n```\ncode words here\n```\nfour")).toBe(4);
  });

  it("extracts deduplicated page ids from workspace URLs", () => {
    const md =
      "See [a](/w/acme/knowledge/pages/page111) and [b](/w/acme/knowledge/pages/page222) and again (/w/acme/knowledge/pages/page111).";

    expect(extractPageReferences(md)).toEqual(["page111", "page222"]);
  });
});
