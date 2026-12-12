"use client";

import { useEffect, useRef } from "react";
import { Extension } from "@tiptap/core";
import { EditorContent, useEditor } from "@tiptap/react";

import { buildKnowledgeExtensions } from "@/lib/knowledge/editor-extensions";
import { KNOWLEDGE_BODY_STYLES } from "@/lib/knowledge/body-styles";

/** Headings may carry an `id`, rendered as the anchor a table of contents links to. */
const HeadingIds = Extension.create({
  name: "headingIds",
  addGlobalAttributes() {
    return [
      {
        types: ["heading"],
        attributes: {
          id: {
            default: null,
            parseHTML: (element) => (element as HTMLElement).id,
            renderHTML: (attributes) =>
              attributes.id ? { id: attributes.id } : {},
          },
        },
      },
    ];
  },
});

/**
 * A page body rendered read-only through the same Tiptap pipeline the editor
 * uses — so a preview or a printout shows exactly what the author sees: tables,
 * task boxes, inline images, embeds. (Plain Markdown renderers drop GFM tables
 * and task lists; this has none of those gaps and adds no dependency.)
 *
 * `anchors` ids the headings in document order for a table of contents;
 * `embedsAsLinks` turns embeds into linked captions for print, where an
 * iframe's content is not reliably painted; `onReady` fires once the body is
 * in the DOM — the print view opens the dialog then, never before.
 */
export function KnowledgePageBody({
  markdown,
  anchors,
  embedsAsLinks = false,
  printOnReady = false,
  onReady,
  label,
}: {
  markdown: string;
  anchors?: string[];
  embedsAsLinks?: boolean;
  /** Open the browser's print dialog once the body is mounted (the print view). */
  printOnReady?: boolean;
  onReady?: () => void;
  label: string;
}) {
  const ready = useRef(onReady);

  ready.current = onReady;

  const content = embedsAsLinks
    ? markdown.replace(
        /!\[embed\]\((https?:\/\/[^)\s]+)\)/g,
        (_, url: string) => `▶ [${url}](${url})`,
      )
    : markdown;

  const editor = useEditor(
    {
      extensions: [
        ...buildKnowledgeExtensions({ placeholder: "" }),
        HeadingIds,
      ],
      content,
      contentType: "markdown",
      editable: false,
      onCreate: ({ editor: instance }) => {
        if (anchors && anchors.length > 0) {
          let index = 0;

          instance.commands.command(({ tr }) => {
            tr.doc.descendants((node, pos) => {
              if (node.type.name !== "heading") return;
              const id = anchors[index];

              index += 1;
              if (id) tr.setNodeMarkup(pos, undefined, { ...node.attrs, id });
            });

            return true;
          });
        }
        // A declarative trigger: a Server Component cannot pass a function prop.
        if (printOnReady) window.print();
        ready.current?.();
      },
      editorProps: {
        attributes: {
          "aria-label": label,
          class:
            "tiptap-content tiptap-readonly min-h-[1px] p-0 text-[13.5px] leading-6 text-foreground outline-none",
          role: "document",
        },
      },
    },
    // Re-create only when the body itself changes — the callbacks are read
    // through a ref so a new function identity never re-renders the document.
    [content, anchors?.join("\u0000")],
  );

  useEffect(() => () => editor?.destroy(), [editor]);

  if (!markdown.trim()) return <p className="text-sm text-muted">&nbsp;</p>;

  return (
    <div className={KNOWLEDGE_BODY_STYLES}>
      <EditorContent editor={editor} />
    </div>
  );
}
