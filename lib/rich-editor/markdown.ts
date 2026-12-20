/**
 * Markdown conversion shared by every rich editor surface. The canonical
 * normalization lives with the knowledge pipeline (one definition, one fixture
 * suite); this module re-exports it under a neutral name and adds the pieces a
 * form composer needs: image references (pasted pictures), plain-text extracts
 * and the size limits the issue schema enforces.
 */
import {
  countWords,
  normalizeMarkdown,
} from "@/lib/knowledge/markdown";

export { countWords, normalizeMarkdown };

/** Mirrors `createIssueSchema.description`: the most an issue description may hold. */
export const MAX_DESCRIPTION_CHARS = 20_000;

const IMAGE = /!\[([^\]]*)\]\(([^)\s]+)(\s+"[^"]*")?\)/g;

export type MarkdownImage = {
  /** The whole match, to replace. */
  raw: string;
  alt: string;
  src: string;
};

/** Every image reference in the text, in document order. */
export function markdownImages(markdown: string): MarkdownImage[] {
  const out: MarkdownImage[] = [];

  for (const match of markdown.matchAll(IMAGE)) {
    out.push({
      raw: match[0],
      alt: match[1] ?? "",
      src: match[2] ?? "",
    });
  }

  return out;
}

/**
 * Rewrites image sources through `resolve`: a returned string replaces the
 * source, null leaves the image untouched. Used when a pasted picture's
 * provisional `blob:` source becomes the stored attachment's URL.
 */
export function replaceImageSources(
  markdown: string,
  resolve: (image: MarkdownImage) => string | null,
): string {
  let out = markdown;

  for (const image of markdownImages(markdown)) {
    const next = resolve(image);

    if (next == null || next === image.src) continue;
    out = out.replace(
      image.raw,
      `![${image.alt}](${next})`,
    );
  }

  return out;
}

/** Drops the images `remove` accepts, then tidies the blank lines they leave. */
export function removeImages(
  markdown: string,
  remove: (image: MarkdownImage) => boolean,
): string {
  const lines = markdown
    .split("\n")
    .map((line) =>
      line.replace(IMAGE, (raw, alt, src) =>
        remove({ raw, alt, src }) ? "" : raw,
      ),
    );
  const out: string[] = [];

  for (const line of lines) {
    const blank = line.trim() === "";

    if (blank && (out.length === 0 || out[out.length - 1].trim() === ""))
      continue;
    out.push(line);
  }
  while (out.length && out[out.length - 1].trim() === "") out.pop();

  return out.join("\n");
}

/** Pasted pictures before they are stored: `blob:` sources never survive a reload. */
export function isProvisionalSource(src: string): boolean {
  return src.startsWith("blob:") || src.startsWith("data:");
}

/** The text a reader sees, for search and similarity hints. */
export function markdownToPlainText(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/(\*\*|__|\*|_|~~|`)/g, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^\s*\d+\.\s+/gm, "")
    .replace(/^\s*>\s?/gm, "")
    .replace(/\|/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** `shot.png` → `shot`: the alt text an inserted picture gets. */
export function altForFile(name: string): string {
  return name.replace(/\.[^.]+$/, "") || "image";
}
