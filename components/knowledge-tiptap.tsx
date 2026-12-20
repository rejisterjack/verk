"use client";

import type { Editor } from "@tiptap/core";

import { useEffect, useRef, useState } from "react";
import { Collaboration } from "@tiptap/extension-collaboration";
import * as Y from "yjs";

import {
  RichMarkdownEditor,
  type InsertMode,
} from "@/components/rich-markdown-editor";
import { embedUrlFor } from "@/lib/knowledge/embeds";
import {
  ENGLISH_EDITOR_LABELS,
  type EditorLabels,
} from "@/lib/knowledge/labels";

/**
 * The Tiptap rich editor for knowledge pages: the shared `RichMarkdownEditor`
 * with this surface's hooks — pictures upload as page assets, a bare link becomes
 * an embed, `/` can link pages and mention people, and (feature-gated) realtime
 * collaboration through a transient Yjs doc. Markdown stays canonical.
 */
export function TiptapMarkdownEditor({
  initialMarkdown,
  onChange,
  workspaceId,
  workspaceSlug,
  pageId,
  teamId,
  labels = ENGLISH_EDITOR_LABELS,
}: {
  initialMarkdown: string;
  onChange: (markdown: string) => void;
  workspaceId: string;
  workspaceSlug: string;
  pageId: string;
  teamId: string;
  labels?: EditorLabels;
}) {
  const [editor, setEditor] = useState<Editor | null>(null);
  // The last markdown the editor emitted: a canonical save from elsewhere is
  // applied only while the editor holds nothing unsaved.
  const lastEmitted = useRef<string | null>(null);
  const [feedback, setFeedback] = useState("");
  const notify = (message: string) => {
    setFeedback(message);
    setTimeout(
      () => setFeedback((current) => (current === message ? "" : current)),
      4000,
    );
  };
  const assetRoute = `/api/workspaces/${workspaceId}/knowledge/pages/${pageId}/assets`;

  /** Upload image files as page assets and insert each at the cursor. */
  async function insertImages(files: File[]) {
    notify(labels.uploadingImage);
    let failed = false;

    for (const file of files) {
      try {
        const form = new FormData();

        form.append("file", file);
        const res = await fetch(assetRoute, { method: "POST", body: form });
        const asset = (await res.json().catch(() => ({}))) as { id?: string };

        if (!res.ok || !asset.id) {
          failed = true;
          continue;
        }
        // The authorized content route: renders for anyone who may view the
        // page, and never exposes the raw storage URL.
        const src = `${assetRoute}/${asset.id}/content?name=${encodeURIComponent(file.name)}`;
        const alt = file.name.replace(/\.[^.]+$/, "");

        editor
          ?.chain()
          .focus()
          .insertContent([
            { type: "image", attrs: { src, alt } },
            { type: "paragraph" },
          ])
          .run();
      } catch {
        failed = true;
      }
    }
    notify(failed ? labels.imageUploadFailed : "");
  }

  /** Insert an embed for a URL, or explain why it cannot be one. */
  function insertEmbed(raw: string): boolean {
    const embed = embedUrlFor(raw.trim());

    if (!embed) {
      notify(labels.notEmbeddable);

      return false;
    }
    editor
      ?.chain()
      .focus()
      .insertContent([
        {
          type: "embed",
          attrs: {
            src: embed.src,
            provider: embed.provider,
            title: embed.provider,
          },
        },
        { type: "paragraph" },
      ])
      .run();

    return true;
  }

  const insertModes: InsertMode[] = [
    {
      id: "page",
      label: labels.slash.linkPage,
      hint: labels.slash.hintPage,
      searchPlaceholder: labels.slash.searchPages,
      search: async (query) => {
        const res = await fetch(
          `/api/workspaces/${workspaceId}/knowledge/search?q=${encodeURIComponent(query)}`,
        );
        const json = (await res.json().catch(() => ({}))) as {
          results?: Array<{ id: string; title: string }>;
        };

        return (json.results ?? []).map((page) => ({
          id: page.id,
          label: page.title,
          insert: `[${page.title}](/w/${workspaceSlug}/knowledge/pages/${page.id})`,
        }));
      },
    },
    {
      id: "mention",
      label: labels.slash.mention,
      hint: labels.slash.hintMention,
      searchPlaceholder: labels.slash.searchPeople,
      search: async (query) => {
        const res = await fetch(
          `/api/workspaces/${workspaceId}/knowledge/subjects?q=${encodeURIComponent(query)}`,
        );
        const json = (await res.json().catch(() => ({}))) as {
          users?: Array<{ id: string; label: string }>;
        };

        return (json.users ?? []).map((user) => ({
          id: user.id,
          label: user.label,
          insert: `@${user.label.replaceAll(" ", "")}`,
        }));
      },
    },
  ];

  // Realtime collaboration (feature-gated): a transient Yjs doc synced through
  // Hocuspocus. Markdown stays canonical — durable revisions still come from
  // the editor's markdown output flowing through the standard autosave path.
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

  // Collaboration bridge: while a live room exists, canonical saves from
  // agents/API/MCP arrive as `knowledge` SSE events and are applied as ONE Yjs
  // transaction — every peer converges through the room, and the canonical
  // revision stays the single write authority.
  useEffect(() => {
    if (!collab || !teamId || !editor) return;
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

          if (typeof body !== "string" || body === initialMarkdown) return;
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

  return (
    <RichMarkdownEditor
      ariaLabel={labels.contentRich}
      contentClassName="px-4 py-3 text-[14px] leading-6"
      extraExtensions={
        collab ? [Collaboration.configure({ document: collab.ydoc })] : undefined
      }
      feedback={feedback}
      initialMarkdown={initialMarkdown}
      insertModes={insertModes}
      labels={labels}
      lockContent={Boolean(collab)}
      minHeightClassName="min-h-[380px]"
      onChange={(markdown) => {
        lastEmitted.current = markdown;
        onChange(markdown);
      }}
      onComment={(instance) => {
        // Quote-selection commenting: capture the selected text plus its
        // surrounding context (the anchor the thread re-attaches with) and
        // hand it to the comment form via the bridge event.
        const { from, to } = instance.state.selection;
        const quote = instance.state.doc.textBetween(from, to, " ").trim();

        if (!quote) return;
        const $pos = instance.state.doc.resolve(from);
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
      }}
      onDropFiles={(files) => {
        void insertImages(files);

        return true;
      }}
      onInsertEmbed={insertEmbed}
      onPasteFiles={(files) => {
        void insertImages(files);

        return true;
      }}
      onPasteText={(text) =>
        /^https:\/\/\S+$/.test(text) ? insertEmbed(text) : false
      }
      onPickImages={(files) => void insertImages(files)}
      onReady={(instance) => setEditor(instance)}
      recreateKeys={[collab, labels]}
    />
  );
}
