"use client";

import { useMemo, useState } from "react";

import { mergeThreeWay } from "@/lib/three-way-merge";

/**
 * The save-conflict experience: base, local, and server Markdown side by side, an
 * automatic three-way merge when it is clean, and explicit keep-local / keep-server /
 * manual choices when it is not. Nothing is written until the user decides.
 */
export function KnowledgeConflictDialog({
  base,
  local,
  server,
  onResolve,
  onClose,
}: {
  base: string;
  local: string;
  server: string;
  onResolve: (choice: {
    action: "merged" | "local" | "server";
    body: string;
  }) => Promise<void>;
  onClose: () => void;
}) {
  const merge = useMemo(
    () => mergeThreeWay(base, local, server),
    [base, local, server],
  );
  const [manualBody, setManualBody] = useState(
    merge.ok ? merge.text : merge.text,
  );
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<"local" | "server" | "merged">(
    merge.ok ? "merged" : "local",
  );
  const shown =
    view === "local" ? local : view === "server" ? server : manualBody;

  async function resolve(action: "merged" | "local" | "server", body: string) {
    setBusy(true);
    try {
      await onResolve({ action, body });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-overlay/80 p-4"
      role="dialog"
    >
      <div className="w-full max-w-2xl space-y-4 rounded-xl border border-separator bg-background p-5 shadow-lg">
        <div>
          <h2 className="text-[16px] font-semibold text-foreground">
            Someone else saved this page
          </h2>
          <p className="mt-0.5 text-[12px] text-muted">
            {merge.ok
              ? "Their change merged cleanly with yours — review and save."
              : `Your edit and theirs touch the same ${merge.ok ? "" : "lines"}. Pick a version or merge by hand.`}
          </p>
        </div>
        <div
          aria-label="Version to show"
          className="flex items-center gap-1"
          role="tablist"
        >
          {(["merged", "local", "server"] as const).map((tab) => (
            <button
              key={tab}
              aria-selected={view === tab}
              className={`rounded-md px-2.5 py-1 text-[12px] font-medium ${view === tab ? "bg-default text-foreground" : "text-muted hover:text-foreground"}`}
              role="tab"
              type="button"
              onClick={() => setView(tab)}
            >
              {tab === "merged"
                ? merge.ok
                  ? "Merged result"
                  : "Merge (conflicts marked)"
                : tab === "local"
                  ? "Your version"
                  : "Their version"}
            </button>
          ))}
        </div>
        {view === "merged" && !merge.ok ? (
          <textarea
            aria-label="Manual merge"
            className="min-h-[220px] w-full resize-y rounded-lg border border-separator bg-surface p-3 font-mono text-[12px] leading-5 text-foreground"
            spellCheck={false}
            value={manualBody}
            onChange={(event) => setManualBody(event.target.value)}
          />
        ) : (
          <pre className="max-h-[260px] overflow-auto whitespace-pre-wrap rounded-lg border border-separator bg-surface p-3 font-mono text-[12px] leading-5 text-foreground">
            {shown}
          </pre>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2">
          <button
            className="rounded-md px-3 py-1.5 text-[12px] font-medium text-muted hover:text-foreground"
            disabled={busy}
            type="button"
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            className="rounded-md border border-separator bg-surface px-3 py-1.5 text-[12px] font-medium text-foreground hover:bg-default"
            disabled={busy}
            type="button"
            onClick={() => void resolve("server", server)}
          >
            Keep theirs
          </button>
          <button
            className="rounded-md border border-separator bg-surface px-3 py-1.5 text-[12px] font-medium text-foreground hover:bg-default"
            disabled={busy}
            type="button"
            onClick={() => void resolve("local", local)}
          >
            Keep mine
          </button>
          <button
            className="rounded-md bg-accent px-3 py-1.5 text-[12px] font-medium text-accent-foreground disabled:opacity-50"
            disabled={busy}
            type="button"
            onClick={() => void resolve("merged", manualBody)}
          >
            {merge.ok ? "Save merged result" : "Save manual merge"}
          </button>
        </div>
      </div>
    </div>
  );
}
