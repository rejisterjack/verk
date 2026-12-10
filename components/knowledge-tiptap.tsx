"use client";

import { useEffect, useRef, useState } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import { Collaboration } from "@tiptap/extension-collaboration";
import * as Y from "yjs";

import { buildKnowledgeExtensions } from "@/lib/knowledge/editor-extensions";

type SlashItem = { id: string; label: string; hint?: string };

const SLASH_ITEMS: SlashItem[] = [
  { id: "h2", label: "Heading 2" },
  { id: "h3", label: "Heading 3" },
  { id: "bullet", label: "Bulleted list" },
  { id: "task", label: "Task list" },
  { id: "code", label: "Code block" },
  { id: "table", label: "Table" },
  { id: "divider", label: "Divider" },
  { id: "page", label: "Link to page…", hint: "search pages" },
  { id: "mention", label: "Mention someone…", hint: "search people" },
];

/**
 * The Tiptap rich editor. All packages are pinned to one exact v3 release. Markdown is
 * canonical: the editor loads the stored Markdown through the (beta) official Markdown
 * extension — `contentType: "markdown"` on init and on every setContent — and serializes
 * back on every change. The server normalizes whatever the serializer produces, and
 * source mode in the parent covers anything the beta parser cannot round-trip yet.
 */
export function TiptapMarkdownEditor({
  initialMarkdown,
  onChange,
  workspaceId,
  workspaceSlug,
  pageId,
  teamId,
}: {
  initialMarkdown: string;
  onChange: (markdown: string) => void;
  workspaceId: string;
  workspaceSlug: string;
  pageId: string;
  teamId: string;
}) {
  const lastEmitted = useRef<string | null>(null);
  // Slash menu: `/` at the start of a line opens block actions and insert searches.
  const [slash, setSlash] = useState<{
    query: string;
    mode: "items" | "page" | "mention";
    top: number;
    left: number;
  } | null>(null);
  const [insertResults, setInsertResults] = useState<
    Array<{ id: string; label: string; insert: string }>
  >([]);
  // Realtime collaboration (feature-gated): a transient Yjs doc synced through
  // Hocuspocus. Markdown stays canonical — durable revisions still come from the
  // editor's markdown output flowing through the standard autosave path.
  const [collab, setCollab] = useState<{ ydoc: Y.Doc } | null>(null);

  useEffect(() => {
    const url = process.env.NEXT_PUBLIC_VERK_COLLABORATION_URL;

    if (!url || !pageId) return;
    let cancelled = false;

    void (async () => {
      try {
        const res = await fetch(
          `/api/workspaces/${workspaceId}/knowledge/pages/${pageId}/collab-token`,
        );

        if (!res.ok) return;
        const { token, url: collabUrl } = (await res.json()) as {
          token?: string;
          url?: string | null;
        };

        if (!token || !collabUrl || cancelled) return;
        const { HocuspocusProvider } = await import("@hocuspocus/provider");
        const ydoc = new Y.Doc();

        new HocuspocusProvider({
          url: collabUrl,
          name: pageId,
          document: ydoc,
          token,
        });
        setCollab({ ydoc });
      } catch {
        // Collaboration is an enhancement — fall back to autosave silently.
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [pageId, workspaceId]);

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
      setSlash(null);

      return;
    }
    const coords = instance.view.coordsAtPos($from.pos);

    setSlash((current) => {
      if (current && current.query === match[1] && current.mode !== "items") {
        return current;
      }

      return {
        query: match[1]!,
        mode: current?.mode ?? "items",
        top: coords.top + 24,
        left: coords.left,
      };
    });
  }

  async function runInsertSearch(mode: "page" | "mention", query: string) {
    if (mode === "page") {
      const res = await fetch(
        `/api/workspaces/${workspaceId}/knowledge/search?q=${encodeURIComponent(query)}`,
      );
      const json = (await res.json().catch(() => ({}))) as {
        results?: Array<{ id: string; title: string }>;
      };

      setInsertResults(
        (json.results ?? []).map((page) => ({
          id: page.id,
          label: page.title,
          insert: `[${page.title}](/w/${workspaceSlug}/knowledge/pages/${page.id})`,
        })),
      );
    } else {
      const res = await fetch(
        `/api/workspaces/${workspaceId}/knowledge/subjects?q=${encodeURIComponent(query)}`,
      );
      const json = (await res.json().catch(() => ({}))) as {
        users?: Array<{ id: string; label: string }>;
      };

      setInsertResults(
        (json.users ?? []).map((user) => ({
          id: user.id,
          label: user.label,
          insert: `@${user.label.replaceAll(" ", "")}`,
        })),
      );
    }
  }

  function applySlash(item: SlashItem) {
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
      case "page":
      case "mention": {
        const mode = item.id as "page" | "mention";

        setSlash((current) =>
          current ? { ...current, mode, query: "" } : current,
        );
        setInsertResults([]);
        void runInsertSearch(mode, "");

        return;
      }
    }
    setSlash(null);
  }

  const editor = useEditor(
    {
      extensions: [
        ...buildKnowledgeExtensions({ undoRedo: collab ? false : undefined }),
        // When realtime collaboration is live, the Yjs doc is the transient editing
        // state; markdown output still flows through the normal autosave path.
        ...(collab
          ? [
              Collaboration.configure({
                document: collab.ydoc,
              }),
            ]
          : []),
      ],
      // Markdown in, Markdown out: without the explicit content type the string would be
      // parsed with the wrong (HTML/JSON) assumption and corrupt the canonical format.
      content: initialMarkdown,
      contentType: "markdown",
      onUpdate: ({ editor: instance }) => {
        const markdown = instance.getMarkdown();

        lastEmitted.current = markdown;
        onChange(markdown);
        syncSlashMenu(instance);
      },
      editorProps: {
        attributes: {
          class:
            "tiptap-content min-h-[380px] px-4 py-3 text-[13.5px] leading-6 text-foreground outline-none",
          "aria-label": "Page content (rich text)",
          role: "textbox",
        },
      },
    },
    // Re-create once the collaboration doc attaches (feature-gated, at most one swap).
    [collab],
  );

  // Adopt externally changed content (a server merge) without clobbering local typing:
  // only reset when the prop differs from both the last thing we emitted and the doc.
  // Skipped while collaborating — the synced doc is the live state.
  useEffect(() => {
    if (!editor || collab || initialMarkdown === lastEmitted.current) return;

    const current = editor.getMarkdown();

    if (current !== initialMarkdown) {
      editor.commands.setContent(initialMarkdown, {
        emitUpdate: false,
        contentType: "markdown",
      });
      lastEmitted.current = initialMarkdown;
    }
  }, [editor, initialMarkdown]);

  // Collaboration bridge: while a live room exists, canonical saves from
  // agents/API/MCP arrive as `knowledge` SSE events and are applied as ONE Yjs
  // transaction — every peer converges through the room, and the canonical
  // revision stays the single write authority.
  useEffect(() => {
    if (!collab || !teamId) return;
    const stream = new EventSource(`/api/teams/${teamId}/events`);

    stream.addEventListener("knowledge", (event) => {
      try {
        const data = JSON.parse((event as MessageEvent).data) as {
          canonical?: Array<{ pageId?: string; revision?: number }>;
        };
        const hit = (data.canonical ?? []).find(
          (entry) => entry.pageId === pageId,
        );

        if (!hit) return;
        // Local unsaved edits win: the autosave/conflict flow reconciles them
        // instead of the room being replaced mid-keystroke.
        if (!editor || lastEmitted.current !== initialMarkdown) return;
        void (async () => {
          const res = await fetch(
            `/api/workspaces/${workspaceId}/knowledge/pages/${pageId}`,
          );

          if (!res.ok) return;
          const { body } = (await res.json()) as { body?: string };

          if (typeof body !== "string" || body === lastEmitted.current) return;
          collab.ydoc.transact(() => {
            editor.commands.setContent(body, {
              contentType: "markdown",
              emitUpdate: true,
            });
          });
        })();
      } catch {
        // Malformed event — the next poll re-offers it.
      }
    });

    return () => stream.close();
  }, [collab, editor, teamId, pageId, workspaceId, initialMarkdown]);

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

  return (
    <div className="rounded-lg border border-separator bg-background">
      <div
        aria-label="Formatting"
        className="flex flex-wrap items-center gap-0.5 border-b border-separator px-2 py-1.5"
        role="toolbar"
      >
        {button("H2", editor.isActive("heading", { level: 2 }), () =>
          editor.chain().focus().toggleHeading({ level: 2 }).run(),
        )}
        {button("H3", editor.isActive("heading", { level: 3 }), () =>
          editor.chain().focus().toggleHeading({ level: 3 }).run(),
        )}
        {button("B", editor.isActive("bold"), () =>
          editor.chain().focus().toggleBold().run(),
        )}
        {button("I", editor.isActive("italic"), () =>
          editor.chain().focus().toggleItalic().run(),
        )}
        {button("S", editor.isActive("strike"), () =>
          editor.chain().focus().toggleStrike().run(),
        )}
        {button("U", editor.isActive("underline"), () =>
          editor.chain().focus().toggleUnderline().run(),
        )}
        {button("`", editor.isActive("code"), () =>
          editor.chain().focus().toggleCode().run(),
        )}
        {button("•", editor.isActive("bulletList"), () =>
          editor.chain().focus().toggleBulletList().run(),
        )}
        {button("1.", editor.isActive("orderedList"), () =>
          editor.chain().focus().toggleOrderedList().run(),
        )}
        {button("☑", editor.isActive("taskList"), () =>
          editor.chain().focus().toggleTaskList().run(),
        )}
        {button("❝", editor.isActive("blockquote"), () =>
          editor.chain().focus().toggleBlockquote().run(),
        )}
        {button("{}", editor.isActive("codeBlock"), () =>
          editor.chain().focus().toggleCodeBlock().run(),
        )}
        {button("—", false, () =>
          editor.chain().focus().setHorizontalRule().run(),
        )}
        {button("▦", false, () =>
          editor
            .chain()
            .focus()
            .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
            .run(),
        )}
        {button("🔗", editor.isActive("link"), () => {
          const url = window.prompt("Link URL");

          if (url)
            editor
              .chain()
              .focus()
              .extendMarkRange("link")
              .setLink({ href: url })
              .run();
          else editor.chain().focus().unsetLink().run();
        })}
        {button(
          "💬",
          false,
          () => {
            // Quote-selection commenting: capture the selected text plus its
            // surrounding context (the anchor the thread re-attaches with) and
            // hand it to the comment form via the bridge event.
            const { from, to } = editor.state.selection;
            const quote = editor.state.doc.textBetween(from, to, " ").trim();

            if (!quote) return;
            const $pos = editor.state.doc.resolve(from);
            const context = $pos.parent.textContent;
            const start = Math.max(0, $pos.parentOffset - 40);

            window.dispatchEvent(
              new CustomEvent("verk-comment-anchor", {
                detail: {
                  quote: quote.slice(0, 500),
                  prefix: context.slice(start, $pos.parentOffset).slice(-200),
                  suffix: context
                    .slice(
                      $pos.parentOffset + (to - from),
                      $pos.parentOffset + (to - from) + 40,
                    )
                    .slice(0, 200),
                },
              }),
            );
          },
          "Comment on selection",
        )}
      </div>
      {slash ? (
        <div
          className="fixed z-40 max-h-64 w-64 overflow-y-auto rounded-lg border border-separator bg-overlay p-1 shadow-lg"
          role="menu"
          style={{ top: slash.top, left: slash.left }}
        >
          {slash.mode === "items" ? (
            SLASH_ITEMS.filter((item) =>
              item.label.toLowerCase().includes(slash.query.toLowerCase()),
            ).map((item) => (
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
                placeholder={
                  slash.mode === "page" ? "Search pages…" : "Search people…"
                }
                onChange={(event) => {
                  if (slash.mode !== "items") {
                    void runInsertSearch(slash.mode, event.target.value);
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
                    setSlash(null);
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
