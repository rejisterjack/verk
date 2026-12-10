"use client";

import { useState } from "react";

/**
 * Copy / download / persist controls for the Agent brief page. The preview is
 * read-only; "Create snapshot" hands the same target to the agent-control plane
 * and navigates to the immutable snapshot page.
 */
export function AgentBriefActions({
  kind,
  targetId,
  teamId,
  teamSlug,
  markdown,
}: {
  kind: string;
  targetId: string;
  teamId: string;
  teamSlug: string;
  markdown: string;
}) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  async function copy() {
    try {
      await navigator.clipboard.writeText(markdown);
      setNote("Copied");
      setTimeout(() => setNote(null), 1_500);
    } catch {
      setNote("Copy failed — use Download instead");
    }
  }

  function download() {
    const blob = new Blob([markdown], { type: "text/markdown" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");

    anchor.href = url;
    anchor.download = `verk-brief-${kind}-${targetId}.md`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  async function createSnapshot() {
    setBusy(true);
    setNote(null);
    try {
      const response = await fetch(`/api/teams/${teamId}/agent/context`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind, targetId }),
      });
      const data = (await response.json()) as {
        snapshotId?: string;
        error?: string;
      };

      if (!response.ok || !data.snapshotId) {
        throw new Error(data.error ?? "Snapshot failed");
      }
      window.location.href = `/t/${teamSlug}/agent/context/${data.snapshotId}`;
    } catch (error) {
      setNote(error instanceof Error ? error.message : "Snapshot failed");
      setBusy(false);
    }
  }

  const buttonClass =
    "rounded-md border border-separator bg-surface px-3 py-1.5 text-[12px] font-medium text-foreground hover:bg-overlay disabled:opacity-50";

  return (
    <div className="flex flex-wrap items-center gap-2">
      {note ? (
        <span className="text-[12px] text-muted" role="status">
          {note}
        </span>
      ) : null}
      <button className={buttonClass} type="button" onClick={() => void copy()}>
        Copy as Markdown
      </button>
      <button className={buttonClass} type="button" onClick={download}>
        Download .md
      </button>
      <button
        className={buttonClass}
        disabled={busy}
        type="button"
        onClick={() => void createSnapshot()}
      >
        {busy ? "Creating…" : "Create snapshot"}
      </button>
    </div>
  );
}
