"use client";

import type { Editor, Extension } from "@tiptap/core";
import type { EditorLabels } from "@/lib/knowledge/labels";

import { useEffect, useRef, useState } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import { TextSelection } from "@tiptap/pm/state";

import { buildRichExtensions } from "@/lib/rich-editor/extensions";
import { ENGLISH_EDITOR_LABELS } from "@/lib/knowledge/labels";

type SlashItem = { id: string; label: string; hint?: string };

/** Block actions for the `/` menu, in the reader's language. */
function slashItems(slash: EditorLabels["slash"]): SlashItem[] {
  return [
    { id: "h2", label: slash.h2 },
    { id: "h3", label: slash.h3 },
    { id: "bullet", label: slash.bulletList },
    { id: "task", label: slash.taskList },
    { id: "code", label: slash.codeBlock },
    { id: "table", label: slash.table },
    { id: "divider", label: slash.divider },
  ];
}

/** A `/`-menu entry that opens a search and inserts what it finds (pages, people, issues). */
export type InsertMode = {
  id: string;
  label: string;
  hint?: string;
  searchPlaceholder: string;
  search: (
    query: string,
  ) => Promise<Array<{ id: string; label: string; insert: string }>>;
};

type InsertResult = { id: string; label: string; insert: string };

export type RichMarkdownEditorProps = {
  /** The Markdown the editor starts from; a later change is adopted when it differs from both the last emission and the document. */
  initialMarkdown: string;
  onChange: (markdown: string) => void;
  labels?: EditorLabels;
  ariaLabel?: string;
  /** Placeholder text in the empty document; defaults to the surface's wording. */
  placeholder?: string;
  minHeightClassName?: string;
  contentClassName?: string;
  /** Extra extensions (collaboration). A change in `recreateKeys` re-creates the editor. */
  extraExtensions?: Extension[];
  recreateKeys?: unknown[];
  /** Skip adopting external content (while a collaboration room is live). */
  lockContent?: boolean;
  isReadOnly?: boolean;
  /** The editor instance, for callers that drive it (SSE bridges, focus). */
  onReady?: (editor: Editor | null) => void;
  /** Pasted pictures. Return true once handled. */
  onPasteFiles?: (files: File[]) => boolean | Promise<boolean>;
  /** Pasted plain text (a bare link becomes an embed where that is supported). */
  onPasteText?: (text: string) => boolean;
  /** Dropped files, with the document position they landed at. Return true once handled. */
  onDropFiles?: (
    files: File[],
    position: number | undefined,
  ) => boolean | Promise<boolean>;
  /** The image toolbar button; omitted, the button is hidden. */
  onPickImages?: (files: File[]) => void;
  /** The embed toolbar button; omitted, the button is hidden. */
  onInsertEmbed?: (url: string) => boolean;
  /** The comment toolbar button (quote-selection commenting); omitted, hidden. */
  onComment?: (editor: Editor) => void;
  /** `/`-menu search entries (pages, people). */
  insertModes?: InsertMode[];
  /** Hides the toolbar (a bare editing surface). */
  hideToolbar?: boolean;
  /** Status line under the toolbar (uploading, failed…). */
  feedback?: string;
};

/**
 * The shared Tiptap rich editor: Markdown in, Markdown out (the official Markdown
 * extension, `contentType: "markdown"`), a formatting toolbar, a `/` menu and
 * pluggable paste/drop handling. Knowledge pages, issue descriptions and
 * comments all mount this one; what differs between surfaces — where pictures
 * upload, what a link becomes, what `/` can insert — is passed in as hooks.
 */
export function RichMarkdownEditor({
  initialMarkdown,
  onChange,
  labels = ENGLISH_EDITOR_LABELS,
  ariaLabel,
  placeholder,
  minHeightClassName = "min-h-[160px]",
  contentClassName = "px-3 py-2 text-[13px] leading-6",
  extraExtensions,
  recreateKeys,
  lockContent = false,
  isReadOnly = false,
  onReady,
  onPasteFiles,
  onPasteText,
  onDropFiles,
  onPickImages,
  onInsertEmbed,
  onComment,
  insertModes,
  hideToolbar = false,
  feedback,
}: RichMarkdownEditorProps) {
  const lastEmitted = useRef<string | null>(null);
  // The instance for the paste/drop handlers, which are created before
  // `useEditor` returns and run after mount.
  const editorRef = useRef<Editor | null>(null);
  const fileInput = useRef<HTMLInputElement | null>(null);
  const imageFiles = (list: FileList | null | undefined) =>
    Array.from(list ?? []).filter((file) => file.type.startsWith("image/"));
  // Slash menu: `/` at the start of a line opens block actions and insert searches.
  const [slash, setSlash] = useState<{
    query: string;
    mode: "items" | string;
    top: number;
    left: number;
  } | null>(null);
  const [insertResults, setInsertResults] = useState<InsertResult[]>([]);
  // The editor's ProseMirror props are fixed at creation when `recreateKeys` is in
  // use, so the handlers read the latest state and callbacks through refs.
  const slashRef = useRef<typeof slash>(null);
  const handlers = useRef({
    onPasteFiles,
    onPasteText,
    onDropFiles,
    onPickImages,
    onInsertEmbed,
    onComment,
  });

  handlers.current = {
    onPasteFiles,
    onPasteText,
    onDropFiles,
    onPickImages,
    onInsertEmbed,
    onComment,
  };

  function setSlashState(next: typeof slash) {
    slashRef.current = next;
    setSlash(next);
  }

  function syncSlashMenu(instance: {
    state: {
      selection: {
        $from: {
          pos: number;
          parentOffset: number;
          parent: { textContent: string };
        };
      };
    };
    view: { coordsAtPos: (pos: number) => { top: number; left: number } };
  }) {
    const { $from } = instance.state.selection;
    const textBefore = $from.parent.textContent.slice(0, $from.parentOffset);
    const match = /(?:^|[^\\])\/(\w*)$/.exec(textBefore);

    if (!match) {
      setSlashState(null);

      return;
    }
    const coords = instance.view.coordsAtPos($from.pos);
    const current = slashRef.current;

    setSlashState(
      current && current.query === match[1] && current.mode !== "items"
        ? current
        : {
            query: match[1]!,
            mode: current?.mode ?? "items",
            top: coords.top + 24,
            left: coords.left,
          },
    );
  }

  async function runInsertSearch(mode: InsertMode, query: string) {
    const results = await mode.search(query);

    setInsertResults(results);
  }

  function applySlash(item: SlashItem) {
    const editor = editorRef.current;

    if (!editor) return;
    // Remove the `/query` trigger text.
    const { $from } = editor.state.selection;
    const textBefore = $from.parent.textContent.slice(0, $from.parentOffset);
    const triggerStart = textBefore.lastIndexOf("/");

    if (triggerStart >= 0) {
      editor
        .chain()
        .focus()
        .deleteRange({
          from: $from.start() + triggerStart,
          to: $from.pos,
        })
        .run();
    }
    const mode = insertModes?.find((entry) => entry.id === item.id);

    if (mode) {
      setSlashState(
        slashRef.current
          ? { ...slashRef.current, mode: mode.id, query: "" }
          : null,
      );
      setInsertResults([]);
      void runInsertSearch(mode, "");

      return;
    }
    switch (item.id) {
      case "h2":
        editor.chain().focus().toggleHeading({ level: 2 }).run();
        break;
      case "h3":
        editor.chain().focus().toggleHeading({ level: 3 }).run();
        break;
      case "bullet":
        editor.chain().focus().toggleBulletList().run();
        break;
      case "task":
        editor.chain().focus().toggleTaskList().run();
        break;
      case "code":
        editor.chain().focus().toggleCodeBlock().run();
        break;
      case "table":
        editor
          .chain()
          .focus()
          .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
          .run();
        break;
      case "divider":
        editor.chain().focus().setHorizontalRule().run();
        break;
    }
    setSlashState(null);
  }

  const editor = useEditor(
    {
      extensions: [
        ...buildRichExtensions({
          placeholder: placeholder ?? labels.placeholder ?? "",
        }),
        ...(extraExtensions ?? []),
      ],
      // Markdown in, Markdown out: without the explicit content type the string would be
      // parsed with the wrong (HTML/JSON) assumption and corrupt the canonical format.
      content: initialMarkdown,
      contentType: "markdown",
      editable: !isReadOnly,
      onUpdate: ({ editor: instance }) => {
        const markdown = instance.getMarkdown();

        lastEmitted.current = markdown;
        onChange(markdown);
        syncSlashMenu(instance);
      },
      editorProps: {
        attributes: {
          class: `tiptap-content ${minHeightClassName} ${contentClassName} text-foreground outline-none`,
          "aria-label": ariaLabel ?? labels.contentRich,
          role: "textbox",
          ...(isReadOnly ? { "aria-readonly": "true" } : {}),
        },
        // Escape closes the `/` menu first; the next one reaches the page.
        handleKeyDown: (_view, event) => {
          if (event.key === "Escape" && slashRef.current) {
            setSlashState(null);

            return true;
          }

          return false;
        },
        // Pasted pictures go to the surface's handler; a bare link becomes an
        // embed where the surface supports them.
        handlePaste: (_view, event) => {
          const files = imageFiles(event.clipboardData?.files);
          const current = handlers.current;

          if (files.length > 0 && current.onPasteFiles)
            return Boolean(current.onPasteFiles(files));
          const text = event.clipboardData?.getData("text/plain")?.trim() ?? "";

          if (current.onPasteText) return current.onPasteText(text);

          return /^https:\/\/\S+$/.test(text) && current.onInsertEmbed
            ? current.onInsertEmbed(text)
            : false;
        },
        handleDrop: (view, event, _slice, moved) => {
          if (moved) return false;
          const files = imageFiles(event.dataTransfer?.files);
          const current = handlers.current;

          if (files.length === 0 || !current.onDropFiles) return false;
          const spot = view.posAtCoords({
            left: event.clientX,
            top: event.clientY,
          });

          if (spot)
            view.dispatch(
              view.state.tr.setSelection(
                TextSelection.near(view.state.doc.resolve(spot.pos)),
              ),
            );

          return Boolean(current.onDropFiles(files, spot?.pos));
        },
      },
    },
    // Re-create once the caller's keys change (a collaboration doc attaching).
    recreateKeys ?? [],
  );

  useEffect(() => {
    editorRef.current = editor;
    onReady?.(editor);
  }, [editor]);

  // Adopt externally changed content (a server merge, a template) without
  // clobbering local typing: only reset when the prop differs from both the last
  // thing we emitted and the doc. Skipped while collaborating — the synced doc is
  // the live state.
  useEffect(() => {
    if (!editor || lockContent || initialMarkdown === lastEmitted.current)
      return;

    const current = editor.getMarkdown();

    if (current !== initialMarkdown) {
      editor.commands.setContent(initialMarkdown, {
        emitUpdate: false,
        contentType: "markdown",
      });
      lastEmitted.current = initialMarkdown;
    }
  }, [editor, initialMarkdown, lockContent]);

  if (!editor) return null;

  const button = (
    label: string,
    active: boolean,
    run: () => void,
    title?: string,
  ) => (
    <button
      className={`min-w-7 rounded-md px-2 py-1.5 text-[12px] font-medium transition-colors ${
        active
          ? "bg-default text-foreground"
          : "text-muted hover:bg-default/60 hover:text-foreground"
      }`}
      title={title ?? label}
      type="button"
      onClick={run}
    >
      {label}
    </button>
  );

  const activeMode = insertModes?.find((entry) => entry.id === slash?.mode);

  return (
    <div className="rounded-lg border border-separator bg-background">
      {!hideToolbar ? (
        <div
          aria-label={labels.formatting}
          className="flex flex-wrap items-center gap-0.5 border-b border-separator px-2 py-1.5"
          role="toolbar"
        >
          {button(
            "H2",
            editor.isActive("heading", { level: 2 }),
            () => editor.chain().focus().toggleHeading({ level: 2 }).run(),
            labels.toolbar.h2,
          )}
          {button(
            "H3",
            editor.isActive("heading", { level: 3 }),
            () => editor.chain().focus().toggleHeading({ level: 3 }).run(),
            labels.toolbar.h3,
          )}
          {button(
            "B",
            editor.isActive("bold"),
            () => editor.chain().focus().toggleBold().run(),
            labels.toolbar.bold,
          )}
          {button(
            "I",
            editor.isActive("italic"),
            () => editor.chain().focus().toggleItalic().run(),
            labels.toolbar.italic,
          )}
          {button(
            "S",
            editor.isActive("strike"),
            () => editor.chain().focus().toggleStrike().run(),
            labels.toolbar.strike,
          )}
          {button(
            "U",
            editor.isActive("underline"),
            () => editor.chain().focus().toggleUnderline().run(),
            labels.toolbar.underline,
          )}
          {button(
            "`",
            editor.isActive("code"),
            () => editor.chain().focus().toggleCode().run(),
            labels.toolbar.code,
          )}
          {button(
            "•",
            editor.isActive("bulletList"),
            () => editor.chain().focus().toggleBulletList().run(),
            labels.toolbar.bulletList,
          )}
          {button(
            "1.",
            editor.isActive("orderedList"),
            () => editor.chain().focus().toggleOrderedList().run(),
            labels.toolbar.orderedList,
          )}
          {button(
            "☑",
            editor.isActive("taskList"),
            () => editor.chain().focus().toggleTaskList().run(),
            labels.toolbar.taskList,
          )}
          {button(
            "❝",
            editor.isActive("blockquote"),
            () => editor.chain().focus().toggleBlockquote().run(),
            labels.toolbar.quote,
          )}
          {button(
            "{}",
            editor.isActive("codeBlock"),
            () => editor.chain().focus().toggleCodeBlock().run(),
            labels.toolbar.codeBlock,
          )}
          {button(
            "—",
            false,
            () => editor.chain().focus().setHorizontalRule().run(),
            labels.toolbar.divider,
          )}
          {button(
            "▦",
            false,
            () =>
              editor
                .chain()
                .focus()
                .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
                .run(),
            labels.toolbar.table,
          )}
          {button(
            "🔗",
            editor.isActive("link"),
            () => {
              const url = window.prompt(labels.linkUrl);

              if (url)
                editor
                  .chain()
                  .focus()
                  .extendMarkRange("link")
                  .setLink({ href: url })
                  .run();
              else editor.chain().focus().unsetLink().run();
            },
            labels.toolbar.link,
          )}
          {onPickImages ? (
            button(
              "🖼",
              false,
              () => fileInput.current?.click(),
              labels.toolbar.image,
            )
          ) : null}
          {onInsertEmbed ? (
            button(
              "▶",
              false,
              () => {
                const url = window.prompt(labels.embedUrl);

                if (url) onInsertEmbed(url);
              },
              labels.toolbar.embed,
            )
          ) : null}
          {onComment
            ? button("💬", false, () => onComment(editor), labels.toolbar.comment)
            : null}
        </div>
      ) : null}
      {feedback ? (
        <p
          aria-live="polite"
          className="border-b border-separator px-3 py-1.5 text-[12px] text-muted"
          role="status"
        >
          {feedback}
        </p>
      ) : null}
      <input
        ref={fileInput}
        hidden
        multiple
        accept="image/*"
        type="file"
        onChange={(event) => {
          const files = imageFiles(event.target.files);

          event.target.value = "";
          if (files.length > 0) onPickImages?.(files);
        }}
      />
      {slash ? (
        <div
          className="fixed z-40 max-h-64 w-64 max-w-[calc(100vw-2rem)] overflow-y-auto rounded-lg border border-separator bg-overlay p-1 shadow-lg"
          role="menu"
          style={{
            top: slash.top,
            left: `min(${slash.left}px, calc(100vw - 17rem))`,
          }}
        >
          {slash.mode === "items" ? (
            [
              ...slashItems(labels.slash),
              ...(insertModes ?? []).map((mode) => ({
                id: mode.id,
                label: mode.label,
                hint: mode.hint,
              })),
            ]
              .filter((item) =>
                item.label.toLowerCase().includes(slash.query.toLowerCase()),
              )
              .map((item) => (
                <button
                  key={item.id}
                  className="flex w-full items-center justify-between px-2.5 py-1.5 text-left text-[12px] text-foreground hover:bg-default/60"
                  role="menuitem"
                  type="button"
                  onClick={() => applySlash(item)}
                >
                  {item.label}
                  {item.hint ? (
                    <span className="text-[11px] text-muted">{item.hint}</span>
                  ) : null}
                </button>
              ))
          ) : (
            <>
              <input
                className="h-7 w-full rounded-md border border-separator bg-background px-2 text-[12px] text-foreground"
                placeholder={activeMode?.searchPlaceholder ?? "Search…"}
                onChange={(event) => {
                  if (slash.mode !== "items" && activeMode) {
                    void runInsertSearch(activeMode, event.target.value);
                  }
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && insertResults[0]) {
                    event.preventDefault();
                    editor
                      ?.chain()
                      .focus()
                      .insertContent(insertResults[0].insert, {
                        contentType: "markdown",
                      })
                      .run();
                    setSlashState(null);
                  }
                }}
              />
              {insertResults.map((result) => (
                <button
                  key={`${slash.mode}-${result.id}`}
                  className="block w-full truncate px-2.5 py-1.5 text-left text-[12px] text-foreground hover:bg-default/60"
                  role="menuitem"
                  type="button"
                  onClick={() => {
                    editor
                      ?.chain()
                      .focus()
                      .insertContent(result.insert, { contentType: "markdown" })
                      .run();
                    setSlashState(null);
                  }}
                >
                  {result.label}
                </button>
              ))}
            </>
          )}
        </div>
      ) : null}
      <EditorContent editor={editor} />
    </div>
  );
}
