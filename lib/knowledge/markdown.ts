/**
 * The canonical Markdown pipeline. Stored page bodies are normalized Markdown — the
 * editor (Tiptap or source mode) is a derived view, never a second format. Normalization
 * is deterministic and idempotent: normalize(normalize(x)) === normalize(x), which the
 * round-trip fixture suite in tests/unit/knowledge-markdown.test.ts proves.
 */
import { embedUrlFor } from "@/lib/knowledge/embeds";

/** Mirrors the save endpoint's body limit. */
export const MAX_MARKDOWN_BYTES = 50_000;

/**
 * Normalizes Markdown to its canonical form:
 *  - CRLF and lone CR become LF; NUL bytes are dropped.
 *  - Trailing whitespace is stripped from each line (a line ending in two spaces is a
 *    hard break, so one trailing space is not meaningful but two are — those we keep).
 *  - Runs of 3+ blank lines collapse to a single blank line.
 *  - The document ends with at most one newline.
 *  - Tabs in leading indentation become two spaces (lists and code fences stay intact).
 *  - Embed references (`![embed](url)`, see `lib/knowledge/embeds.ts`) are rewritten to
 *    their embeddable form — outside code fences, where the text is an example.
 */
export function normalizeMarkdown(text: string): string {
  const lf = text.replace(/\r\n?/g, "\n").replace(/\0/g, "");
  const lines = lf.split("\n");
  const out: string[] = [];
  let inFence = false;
  let fenceChar = "";

  for (const line of lines) {
    const fence = /^\s*(`{3,}|~{3,})/.exec(line);

    if (fence) {
      if (!inFence) {
        inFence = true;
        fenceChar = fence[1]![0]!;
      } else if (fence[1]![0] === fenceChar) {
        inFence = false;
      }
      out.push(line);
      continue;
    }
    if (inFence) {
      out.push(line);
      continue;
    }

    let next = line
      .replace(/^\t+/, (tabs) => "  ".repeat(tabs.length))
      .replaceAll(
        /!\[embed\]\(([^)\s]+)(\s+"[^"]*")?\)/g,
        (whole: string, url: string, title?: string) => {
          const embed = embedUrlFor(url);

          return embed && embed.src !== url
            ? `![embed](${embed.src}${title ?? ""})`
            : whole;
        },
      );

    // Trailing whitespace: 2+ trailing spaces are a hard line break — keep exactly two.
    if (/\S/.test(next) && /\s{2,}$/.test(next)) {
      next = next.replace(/\s+$/, "") + "  ";
    } else {
      next = next.replace(/\s+$/, "");
    }
    // Collapse blank runs: skip a blank line right after another blank line.
    const isBlank = next === "";

    if (isBlank && (out.length === 0 || out[out.length - 1] === "")) continue;
    out.push(next);
  }

  while (out.length > 0 && out[out.length - 1] === "") out.pop();

  return out.length ? out.join("\n") + "\n" : "";
}

/** True when the text is already in canonical form. */
export function isNormalizedMarkdown(text: string): boolean {
  return normalizeMarkdown(text) === text;
}

/**
 * Slugifies a page title into a URL path segment: lowercase, letters/digits kept,
 * everything else becomes a single hyphen, max 64 chars. Empty results become "page".
 */
export function slugifyPageSlug(title: string): string {
  const slug = title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64)
    .replace(/-+$/g, "");

  return slug || "page";
}

/**
 * Makes `slug` unique among `existing` by appending -2, -3, … Borrowed names never
 * collide; the first suffix that fits wins.
 */
export function uniquePageSlug(
  slug: string,
  existing: Iterable<string>,
): string {
  const taken = new Set(existing);

  if (!taken.has(slug)) return slug;
  for (let n = 2; n < 1000; n += 1) {
    const candidate = `${slug}-${n}`;

    if (!taken.has(candidate)) return candidate;
  }

  return `${slug}-${Date.now()}`;
}

export type MarkdownHeading = { level: 1 | 2 | 3 | 4 | 5 | 6; text: string };

/**
 * A stable, readable anchor for the nth heading of a page (`#imported-from-word-0`).
 * Shared by the print view's table of contents and the read-only renderer, so the
 * links and the ids they target can never disagree.
 */
export function headingAnchor(text: string, index: number): string {
  const base = text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  return `${base || "section"}-${index}`;
}

/**
 * Extracts ATX headings for the page outline. Fenced code blocks are skipped so a
 * `# comment` inside a code fence never becomes a heading.
 */
export function extractHeadings(markdown: string): MarkdownHeading[] {
  const headings: MarkdownHeading[] = [];
  let inFence = false;
  let fenceMarker = "";

  for (const line of markdown.split("\n")) {
    const fence = /^\s*(```+|~~~+)/.exec(line);

    if (fence) {
      if (!inFence) {
        inFence = true;
        fenceMarker = fence[1]!;
      } else if (fence[1]!.startsWith(fenceMarker[0]!)) {
        inFence = false;
      }
      continue;
    }
    if (inFence) continue;

    const match = /^(#{1,6})\s+(.*)$/.exec(line);

    if (match) {
      headings.push({
        level: match[1]!.length as MarkdownHeading["level"],
        text: match[2]!.replace(/\s+#+\s*$/, "").trim(),
      });
    }
  }

  return headings;
}

/** Rough word count for the editor status bar. */
export function countWords(markdown: string): number {
  const words = markdown
    .replace(/```[\s\S]*?```/g, " ")
    .split(/\s+/)
    .filter(Boolean);

  return words.length;
}

const PAGE_URL = /\/w\/([a-z0-9-]+)\/knowledge\/pages\/([a-z0-9]+)/g;

/** Internal page references (workspace page URLs) found in a body, deduplicated. */
export function extractPageReferences(markdown: string): string[] {
  const ids = new Set<string>();

  for (const match of markdown.matchAll(PAGE_URL)) {
    ids.add(match[2]!);
  }

  return [...ids];
}
