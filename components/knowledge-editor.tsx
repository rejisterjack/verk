"use client";

import dynamic from "next/dynamic";
import { useEffect, useMemo, useRef, useState } from "react";

import { MarkdownBody } from "@/components/markdown-body";
import { countWords } from "@/lib/knowledge/markdown";

const TiptapMarkdownEditor = dynamic(
  () =>
    import("@/components/knowledge-tiptap").then(
      (mod) => mod.TiptapMarkdownEditor,
    ),
  { ssr: false },
);

const KnowledgeConflictDialog = dynamic(
  () =>
    import("@/components/knowledge-conflict").then(
      (mod) => mod.KnowledgeConflictDialog,
    ),
  { ssr: false },
);

/**
 * The page editor. Source mode is always available — Markdown is canonical, so this is a
 * complete editor on its own (Tiptap mounts on the same save path later). Autosave is
 * debounced and optimistic: each save carries the markdown it started from
 * (`baseMarkdown`) and the revision it expects, so the server three-way merges instead of
 * silently overwriting.
 */
export function KnowledgeEditor({
  workspaceId,
  workspaceSlug,
  pageId,
  teamId,
  initialTitle,
  initialBody,
  initialRevision,
}: {
  workspaceId: string;
  workspaceSlug: string;
  pageId: string;
  teamId: string;
  initialTitle: string;
  initialBody: string;
  initialRevision: number;
}) {
  const [title, setTitle] = useState(initialTitle);
  const [body, setBody] = useState(initialBody);
  const [savedTitle, setSavedTitle] = useState(initialTitle);
  const [savedBody, setSavedBody] = useState(initialBody);
  const [savedRevision, setSavedRevision] = useState(initialRevision);
  const [status, setStatus] = useState<
    "idle" | "dirty" | "saving" | "saved" | "conflict" | "error"
  >("idle");
  const [message, setMessage] = useState("");
  const [mode, setMode] = useState<"write" | "source" | "preview">("write");
  const [conflict, setConflict] = useState<{
    base: string;
    local: string;
    server: string;
  } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const dirty = title !== savedTitle || body !== savedBody;
  const words = useMemo(() => countWords(body), [body]);

  async function save(nextTitle: string, nextBody: string) {
    setStatus("saving");

    // Offline: queue the save in the IndexedDB outbox instead of failing. The
    // sync engine flushes it to this same workspace route with baseMarkdown, so
    // the server three-way merges exactly like an online save.
    const queueOffline = async () => {
      const { isOfflineEnabled } = await import("@/lib/offline/feature");

      if (!isOfflineEnabled()) return false;
      const { queueDocumentSave } =
        await import("@/lib/offline/document-repository");

      await queueDocumentSave({
        teamId,
        documentId: pageId,
        workspaceId,
        title: nextTitle,
        body: nextBody,
        baseBody: savedBody,
      });
      setSavedTitle(nextTitle);
      setSavedBody(nextBody);
      setStatus("saved");
      setMessage("Offline — saved locally and queued to sync.");
      setTimeout(() => setStatus((s) => (s === "saved" ? "idle" : s)), 2000);

      return true;
    };

    if (!navigator.onLine && (await queueOffline())) return;
    try {
      const response = await fetch(
        `/api/workspaces/${workspaceId}/knowledge/pages/${pageId}`,
        {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            title: nextTitle,
            body: nextBody,
            baseMarkdown: savedBody,
            revision: savedRevision,
          }),
        },
      );

      if (response.status === 412 || response.status === 409) {
        // Real conflict experience: fetch the server copy and let the user choose —
        // auto-merge, keep mine, keep theirs, or merge by hand. Nothing is lost.
        setStatus("conflict");
        try {
          const serverRes = await fetch(
            `/api/workspaces/${workspaceId}/knowledge/pages/${pageId}`,
          );
          const server = (await serverRes.json()) as {
            body?: string;
            revision?: number;
          };

          setConflict({
            base: savedBody,
            local: nextBody,
            server: server.body ?? savedBody,
          });
          setMessage(
            "Someone else saved this page. Choose how to combine the versions.",
          );
        } catch {
          setMessage(
            "Someone else saved this page. Reload to see their version.",
          );
        }

        return;
      }
      if (!response.ok) throw new Error("save failed");

      const saved = (await response.json()) as {
        title: string;
        body: string;
        revision: number;
      };

      // Adopt the server's merged result — it may combine our edit with someone else's.
      setSavedTitle(saved.title);
      setSavedBody(saved.body);
      setSavedRevision(saved.revision);
      setTitle(saved.title);
      setBody(saved.body);
      setStatus("saved");
      setMessage("");
      setTimeout(() => setStatus((s) => (s === "saved" ? "idle" : s)), 2000);
    } catch {
      // The network can drop mid-request: land the edit in the outbox rather
      // than showing an error the user cannot act on.
      if (await queueOffline()) return;
      setStatus("error");
      setMessage("Could not save. Retrying with your next change…");
    }
  }

  /** Conflict resolution: the chosen body is written with force (no second merge). */
  async function resolveConflict(choice: {
    action: "merged" | "local" | "server";
    body: string;
  }) {
    if (choice.action === "server") {
      setConflict(null);
      setBody(choice.body);
      setSavedBody(choice.body);
      setTitle(savedTitle);
      setStatus("idle");
      setMessage("Kept their version.");

      return;
    }
    const response = await fetch(
      `/api/workspaces/${workspaceId}/knowledge/pages/${pageId}`,
      {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          title,
          body: choice.body,
          force: true,
        }),
      },
    );

    if (!response.ok) {
      setMessage("Could not save the resolution. Try again.");

      return;
    }
    const saved = (await response.json()) as {
      title: string;
      body: string;
      revision: number;
    };

    setConflict(null);
    setSavedTitle(saved.title);
    setSavedBody(saved.body);
    setSavedRevision(saved.revision);
    setTitle(saved.title);
    setBody(saved.body);
    setStatus("idle");
    setMessage(
      choice.action === "merged"
        ? "Saved the merged result."
        : "Kept your version.",
    );
  }

  useEffect(() => {
    // While a conflict dialog is open, autosave pauses — the user decides what saves.
    if (conflict) return;
    if (!dirty) {
      setStatus((s) => (s === "dirty" ? "idle" : s));

      return;
    }
    setStatus((s) => (s === "saving" || s === "conflict" ? s : "dirty"));
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => save(title, body), 900);

    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [title, body, conflict]);

  useEffect(() => {
    const guard = (event: BeforeUnloadEvent) => {
      if (title !== savedTitle || body !== savedBody) event.preventDefault();
    };

    window.addEventListener("beforeunload", guard);

    return () => window.removeEventListener("beforeunload", guard);
  }, [title, body, savedTitle, savedBody]);

  return (
    <div className="space-y-3">
      <input
        aria-label="Page title"
        className="w-full border-none bg-transparent text-[22px] font-semibold tracking-tight text-foreground outline-none"
        value={title}
        onChange={(event) => setTitle(event.target.value)}
      />
      <div className="flex items-center justify-between gap-2 border-b border-separator pb-2">
        <div
          aria-label="Editor mode"
          className="flex items-center gap-1"
          role="tablist"
        >
          <button
            aria-selected={mode === "write"}
            className={`rounded-md px-2.5 py-1 text-[12px] font-medium transition-colors ${
              mode === "write"
                ? "bg-default text-foreground"
                : "text-muted hover:text-foreground"
            }`}
            role="tab"
            type="button"
            onClick={() => setMode("write")}
          >
            Write
          </button>
          <button
            aria-selected={mode === "source"}
            className={`rounded-md px-2.5 py-1 text-[12px] font-medium transition-colors ${
              mode === "source"
                ? "bg-default text-foreground"
                : "text-muted hover:text-foreground"
            }`}
            role="tab"
            type="button"
            onClick={() => setMode("source")}
          >
            Source
          </button>
          <button
            aria-selected={mode === "preview"}
            className={`rounded-md px-2.5 py-1 text-[12px] font-medium transition-colors ${
              mode === "preview"
                ? "bg-default text-foreground"
                : "text-muted hover:text-foreground"
            }`}
            role="tab"
            type="button"
            onClick={() => setMode("preview")}
          >
            Preview
          </button>
        </div>
        <p aria-live="polite" className="text-[12px] tabular-nums text-muted">
          {words} {words === 1 ? "word" : "words"}
          {" · "}
          {status === "saving"
            ? "Saving…"
            : status === "saved"
              ? "Saved"
              : status === "dirty"
                ? "Unsaved changes"
                : status === "conflict" || status === "error"
                  ? message
                  : "Up to date"}
        </p>
      </div>

      {conflict ? (
        <KnowledgeConflictDialog
          base={conflict.base}
          local={conflict.local}
          server={conflict.server}
          onClose={() => {
            setConflict(null);
            setStatus("dirty");
          }}
          onResolve={resolveConflict}
        />
      ) : null}

      {status === "conflict" && !conflict ? (
        <div
          className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-[12px] text-foreground"
          role="alert"
        >
          {message}{" "}
          <button
            className="font-medium text-accent hover:underline"
            type="button"
            onClick={() => window.location.reload()}
          >
            Reload
          </button>
        </div>
      ) : status === "conflict" ? (
        <div
          className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-[12px] text-foreground"
          role="alert"
        >
          {message}
        </div>
      ) : null}

      {mode === "write" ? (
        <div className="prose prose-sm max-w-none [&_.tiptap-content:focus]:outline-none [&_.tiptap-content_h1]:text-[20px] [&_.tiptap-content_h2]:text-[16px] [&_.tiptap-content_h3]:text-[14px] [&_.tiptap-content_p]:my-2 [&_.tiptap-content_ul]:my-2 [&_.tiptap-content_ol]:my-2 [&_.tiptap-content_li]:my-0.5 [&_.tiptap-content_blockquote]:border-l-2 [&_.tiptap-content_blockquote]:border-separator [&_.tiptap-content_blockquote]:pl-3 [&_.tiptap-content_pre]:rounded-md [&_.tiptap-content_pre]:bg-surface [&_.tiptap-content_pre]:p-3 [&_.tiptap-content_code]:text-xs [&_.tiptap-content_table]:border-collapse [&_.tiptap-content_td]:border [&_.tiptap-content_td]:border-separator [&_.tiptap-content_td]:px-2 [&_.tiptap-content_td]:py-1 [&_.tiptap-content_th]:border [&_.tiptap-content_th]:border-separator [&_.tiptap-content_th]:bg-surface [&_.tiptap-content_th]:px-2 [&_.tiptap-content_th]:py-1 [&_.tiptap-content_p_is-editor-empty:first-child]:text-muted">
          <TiptapMarkdownEditor
            initialMarkdown={body}
            pageId={pageId}
            teamId={teamId}
            workspaceId={workspaceId}
            workspaceSlug={workspaceSlug}
            onChange={setBody}
          />
        </div>
      ) : mode === "source" ? (
        <textarea
          aria-label="Page content (Markdown)"
          className="min-h-[420px] w-full resize-y rounded-lg border border-separator bg-background p-4 font-mono text-[12.5px] leading-6 text-foreground outline-none focus:border-accent"
          spellCheck={false}
          value={body}
          onChange={(event) => setBody(event.target.value)}
        />
      ) : (
        <div className="min-h-[420px] rounded-lg border border-separator bg-background p-4">
          <MarkdownBody text={body} />
        </div>
      )}
    </div>
  );
}
