import type { JSONContent, MarkdownToken } from "@tiptap/core";

import { mergeAttributes, Node } from "@tiptap/core";
import { Markdown } from "@tiptap/markdown";
import { Placeholder } from "@tiptap/extension-placeholder";
import Paragraph from "@tiptap/extension-paragraph";
import StarterKit from "@tiptap/starter-kit";
import { Table } from "@tiptap/extension-table";
import { TableCell } from "@tiptap/extension-table-cell";
import { TableHeader } from "@tiptap/extension-table-header";
import { TableRow } from "@tiptap/extension-table-row";
import { TaskItem } from "@tiptap/extension-task-item";
import { TaskList } from "@tiptap/extension-task-list";

import { embedUrlFor, isEmbedAlt } from "@/lib/knowledge/embeds";

/**
 * Keeps image-bearing paragraphs intact. The stock paragraph handler (in
 * `@tiptap/extension-paragraph`) hoists a paragraph whose only token is an
 * image into a top-level node — right for block images, invalid for the inline
 * image and embed nodes here, because an inline node cannot be a document child
 * (ProseMirror then rejects the whole document). This override parses the lone
 * image first: when it came back inline the paragraph keeps it; anything else
 * falls through to the stock behaviour unchanged.
 */
const MediaSafeParagraph = Paragraph.extend({
  parseMarkdown(token, helpers) {
    const tokens = token.tokens ?? [];

    if (tokens.length === 1 && tokens[0]?.type === "image") {
      const parsed = helpers.parseChildren([tokens[0]]) as JSONContent[];
      const only = parsed.length === 1 ? parsed[0] : undefined;

      if (only && (only.type === "image" || only.type === "embed")) {
        return helpers.createNode("paragraph", undefined, parsed);
      }

      return parsed;
    }

    return this.parent?.(token, helpers) ?? [];
  },
});

/**
 * `@tiptap/markdown` consults exactly ONE handler per token type — the first
 * extension registered for it — both when parsing and when rendering. That
 * shapes this file: the image node owns the markdown image token and hands the
 * `embed` sentinel alt to the embed node itself, while the embed node's
 * renderer is reached through the node-type registry. A parser declines a
 * token by returning `[]`, which lets the next handler run.
 */

/**
 * Inline image. Markdown is `![alt](src "title")`. `src` normally points at the
 * page's authorized asset route — pastes and drops upload there (see the
 * editor) — so the image renders for anyone who may view the page and never
 * exposes a raw storage URL. An image whose alt is the `embed` sentinel and
 * whose URL is a known provider becomes the embed node instead.
 */
const Image = Node.create({
  name: "image",
  inline: true,
  group: "inline",
  atom: true,
  selectable: true,
  draggable: true,
  addAttributes() {
    return {
      src: {
        default: null,
        parseHTML: (element) => (element as HTMLElement).getAttribute("src"),
      },
      alt: {
        default: null,
        parseHTML: (element) => (element as HTMLElement).getAttribute("alt"),
      },
      title: {
        default: null,
        parseHTML: (element) => (element as HTMLElement).getAttribute("title"),
      },
    };
  },
  parseMarkdown(token: MarkdownToken) {
    if (!token.href) return [];

    if (isEmbedAlt(token.text)) {
      const embed = embedUrlFor(token.href);

      // An unknown provider stays a plain image so the URL never disappears.
      if (embed) {
        return {
          type: "embed",
          attrs: {
            src: embed.src,
            provider: embed.provider,
            title: token.title ?? null,
          },
        };
      }
    }

    return {
      type: "image",
      attrs: {
        src: token.href,
        alt: token.text ?? "",
        title: token.title ?? null,
      },
    };
  },
  renderMarkdown(node: JSONContent) {
    const alt = String(node.attrs?.alt ?? "").replaceAll("]", "\\]");
    const title = node.attrs?.title
      ? ` "${String(node.attrs.title).replaceAll('"', '\\"')}"`
      : "";

    return `![${alt}](${node.attrs?.src ?? ""}${title})`;
  },
  parseHTML() {
    return [{ tag: "img[src]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["img", mergeAttributes(HTMLAttributes, { class: "verk-image" })];
  },
});

/**
 * Inline embed (YouTube, Vimeo, Loom, Figma). Markdown is the image syntax with
 * the `embed` alt sentinel: `![embed](https://www.youtube-nocookie.com/embed/…)`
 * — portable, since the URL stays visible anywhere the Markdown is read. The
 * image node parses that token; this node's renderer is reached through the
 * node-type registry, so it only ever sees embed nodes.
 */
const Embed = Node.create({
  name: "embed",
  inline: true,
  group: "inline",
  atom: true,
  selectable: true,
  addAttributes() {
    return {
      src: {
        default: null,
        parseHTML: (element) => (element as HTMLElement).getAttribute("src"),
      },
      provider: {
        default: "generic",
        parseHTML: (element) =>
          (element as HTMLElement).getAttribute("data-embed") ?? "generic",
      },
      title: {
        default: null,
        parseHTML: (element) => (element as HTMLElement).getAttribute("title"),
      },
    };
  },
  renderMarkdown(node: JSONContent) {
    const title = node.attrs?.title
      ? ` "${String(node.attrs.title).replaceAll('"', '\\"')}"`
      : "";

    return `![embed](${node.attrs?.src ?? ""}${title})`;
  },
  parseHTML() {
    return [{ tag: "iframe[data-embed]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return [
      "iframe",
      mergeAttributes(HTMLAttributes, {
        allowfullscreen: "",
        class: "verk-embed",
        "data-embed": HTMLAttributes.provider ?? "generic",
        loading: "lazy",
        referrerpolicy: "strict-origin-when-cross-origin",
        // An accessible name that says what is embedded, not just "Embed".
        title:
          HTMLAttributes.title ??
          `${HTMLAttributes.provider ?? "External"} embed`,
      }),
    ];
  },
});

/**
 * The one extension set every editor surface uses: the Tiptap editor component
 * AND the Markdown round-trip test suite. Keeping it in a DOM-free module means
 * the tests construct exactly the schema the product runs — a regression in the
 * pinned Tiptap release fails CI before users see it.
 *
 * `undoRedo: false` is passed only when realtime collaboration is live (the Yjs
 * doc brings its own shared history; local undo would diverge).
 */
export function buildKnowledgeExtensions(
  options: { undoRedo?: false; placeholder?: string } = {},
) {
  return [
    StarterKit.configure({
      link: { openOnClick: false },
      heading: { levels: [1, 2, 3, 4] },
      undoRedo: options.undoRedo,
      // Replaced by MediaSafeParagraph below (same node, image-safe parser).
      paragraph: false,
    }),
    MediaSafeParagraph,
    Markdown,
    Image,
    Embed,
    Table.configure({ resizable: false }),
    TableRow,
    TableHeader,
    TableCell,
    TaskList,
    TaskItem.configure({ nested: true }),
    Placeholder.configure({
      placeholder:
        options.placeholder ??
        "Write in Markdown — or switch to Source for commands.",
    }),
  ];
}
