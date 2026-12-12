"use client";

import dynamic from "next/dynamic";
import { useEffect, useMemo, useRef, useState } from "react";

import { KNOWLEDGE_BODY_STYLES } from "@/lib/knowledge/body-styles";
import { countWords } from "@/lib/knowledge/markdown";
import {
  ENGLISH_EDITOR_LABELS,
  type EditorLabels,
} from "@/lib/knowledge/labels";

const TiptapMarkdownEditor = dynamic(
  () =>
    import("@/components/knowledge-tiptap").then(
      (mod) => mod.TiptapMarkdownEditor,
    ),
  { ssr: false },
);

const KnowledgePageBody = dynamic(
  () =>
    import("@/components/knowledge-page-body").then(
      (mod) => mod.KnowledgePageBody,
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
  labels = ENGLISH_EDITOR_LABELS,
}: {
  workspaceId: string;
  workspaceSlug: string;
  pageId: string;
  teamId: string;
  initialTitle: string;
  initialBody: string;
  initialRevision: number;
  labels?: EditorLabels;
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
  const docxInput = useRef<HTMLInputElement | null>(null);

  const dirty = title !== savedTitle || body !== savedBody;

  // Share the live draft with the page's other panels: "Save as template"
  // captures what the editor holds now, not the body the page rendered with.
  useEffect(() => {
    window.dispatchEvent(
      new CustomEvent("verk-knowledge-draft", { detail: { title, body } }),
    );
  }, [title, body]);
  const words = useMemo(() => countWords(body), [body]);

  /** Replace the page with a Word document's content (Markdown is canonical). */
  async function importWord(file: File) {
    try {
      const { docxToMarkdown } = await import("@/lib/knowledge/docx");
      const markdown = docxToMarkdown(new Uint8Array(await file.arrayBuffer()));

      if (body.trim() && !window.confirm(labels.importReplaceConfirm)) return;
      setBody(markdown);
      setMessage(labels.imported);
    } catch {
      setMessage(labels.importFailed);
      setStatus("error");
      setTimeout(() => setStatus((s) => (s === "error" ? "idle" : s)), 4000);
    }
  }

  /** The page as a .docx, generated in the browser. */
  async function exportWord() {
    const { docxFileName, markdownToDocx } =
      await import("@/lib/knowledge/docx");
    const bytes = markdownToDocx(body, { title });
    const url = URL.createObjectURL(
      new Blob([bytes as BlobPart], {
        type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      }),
    );
    const link = document.createElement("a");

    link.href = url;
    link.download = docxFileName(title);
    link.click();
    URL.revokeObjectURL(url);
  }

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
      setMessage(labels.offlineQueued);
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
          setMessage(labels.someoneSaved);
        } catch {
          setMessage(labels.reloadToSee);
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
      setMessage(labels.saveRetry);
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
      setMessage(labels.keptTheirs);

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
      setMessage(labels.couldNotResolve);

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
      choice.action === "merged" ? labels.savedMerged : labels.keptYours,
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
        aria-label={labels.pageTitle}
        className="w-full border-none bg-transparent text-[22px] font-semibold tracking-tight text-foreground outline-none"
        value={title}
        onChange={(event) => setTitle(event.target.value)}
      />
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-separator pb-2">
        <div
          aria-label={labels.formatting}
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
            {labels.write}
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
            {labels.source}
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
            {labels.preview}
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={docxInput}
            hidden
            accept=".docx"
            type="file"
            onChange={(event) => {
              const file = event.target.files?.[0];

              event.target.value = "";
              if (file) void importWord(file);
            }}
          />
          <button
            className="rounded-md px-2 py-1 text-[12px] font-medium text-muted transition-colors hover:bg-default/60 hover:text-foreground"
            type="button"
            onClick={() => docxInput.current?.click()}
          >
            {labels.importWord}
          </button>
          <button
            className="rounded-md px-2 py-1 text-[12px] font-medium text-muted transition-colors hover:bg-default/60 hover:text-foreground"
            type="button"
            onClick={() => void exportWord()}
          >
            {labels.exportWord}
          </button>
          <p aria-live="polite" className="text-[12px] tabular-nums text-muted">
            {words} {words === 1 ? labels.word : labels.words}
            {" · "}
            {status === "saving"
              ? labels.saving
              : status === "saved"
                ? labels.saved
                : status === "dirty"
                  ? labels.unsaved
                  : status === "conflict" || status === "error"
                    ? message
                    : labels.upToDate}
          </p>
        </div>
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
          className="rounded-md border border-warning/40 bg-warning-soft px-3 py-2 text-[12px] text-warning-soft-foreground"
          role="alert"
        >
          {message}{" "}
          <button
            className="font-medium text-accent hover:underline"
            type="button"
            onClick={() => window.location.reload()}
          >
            {labels.reload}
          </button>
        </div>
      ) : status === "conflict" ? (
        <div
          className="rounded-md border border-warning/40 bg-warning-soft px-3 py-2 text-[12px] text-warning-soft-foreground"
          role="alert"
        >
          {message}
        </div>
      ) : null}

      {mode === "write" ? (
        // The editor mounts client-only; reserving its height keeps everything
        // below it from jumping when it appears.
        <div className={`${KNOWLEDGE_BODY_STYLES} min-h-[420px]`}>
          <TiptapMarkdownEditor
            initialMarkdown={body}
            labels={labels}
            pageId={pageId}
            teamId={teamId}
            workspaceId={workspaceId}
            workspaceSlug={workspaceSlug}
            onChange={setBody}
          />
        </div>
      ) : mode === "source" ? (
        <textarea
          aria-label={labels.contentSource}
          className="min-h-[420px] w-full resize-y rounded-lg border border-separator bg-background p-4 font-mono text-[13px] leading-6 text-foreground outline-none focus:border-accent"
          spellCheck={false}
          value={body}
          onChange={(event) => setBody(event.target.value)}
        />
      ) : (
        <div className="min-h-[420px] rounded-lg border border-separator bg-background p-4">
          <KnowledgePageBody label={labels.contentRich} markdown={body} />
        </div>
      )}
    </div>
  );
}
