"use client";

import { useEffect, useState } from "react";

type Run = {
  id: string;
  status: string;
  phase: string;
  createdAt: string;
  expiresAt: string;
  includeArchived: boolean;
  error: string | null;
  parts: {
    number: number;
    phase: string;
    sha256: string;
    size: number;
    summary: {
      issues: number;
      documents: number;
      files: number;
      missingFiles: number;
    };
  }[];
};
const active = (run: Run) =>
  run.status === "running" || run.status === "queued";
const style =
  "inline-flex h-8 items-center rounded-md border border-separator bg-surface px-3 text-[12px] font-medium text-foreground hover:bg-default disabled:opacity-50";
const link = "font-medium text-accent hover:underline";
const time = (date: string) => new Date(date).toLocaleString();

async function call(url: string, method = "GET", signal?: AbortSignal) {
  const response = await fetch(url, { method, cache: "no-store", signal });
  if (!response.ok)
    throw new Error(
      (await response.json().catch(() => null))?.error ??
        "Unable to load exports.",
    );
  return response;
}

export function LinearExportPanel({
  teamId,
  teamSlug,
  background,
}: {
  teamId: string;
  teamSlug: string;
  background: boolean;
}) {
  const [archived, setArchived] = useState(false);
  const [runs, setRuns] = useState<Run[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [version, refresh] = useState(0);
  const [confirm, setConfirm] = useState<string | null>(null);
  const base = `/api/teams/${teamId}/export/linear`;
  const url = base + (archived ? "?archived=1" : "");
  useEffect(() => {
    if (!background) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const response = await call(base + "?runs=1", "GET", controller.signal);
        const rows: Run[] = await response.json();
        if (controller.signal.aborted) return;
        setRuns(rows);
        if (rows.some(active)) timer = setTimeout(load, 4000);
        else if (rows.length) timer = setTimeout(load, 60000);
      } catch (cause) {
        if (!controller.signal.aborted)
          setError(
            cause instanceof Error ? cause.message : "Unable to load exports.",
          );
      }
    }
    void load();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [base, background, version]);

  async function change(runId?: string) {
    setBusy(true);
    setError("");
    try {
      await call(runId ? base + "/" + runId : url, runId ? "DELETE" : "POST");
      setConfirm(null);
      refresh((n) => n + 1);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Unable to update export.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3 text-[13px]">
      <p className="text-muted">
        Download up to 20,000 issues in a single ZIP with CSV, comments,
        history, project documents and files.
      </p>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          name="exportArchived"
          checked={archived}
          onChange={(event) => setArchived(event.target.checked)}
        />
        Include archived issues and projects
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <a href={url} className={link}>
          Download {teamSlug}-linear.zip
        </a>
        {background && (
          <button
            type="button"
            className={style}
            disabled={busy || runs.some(active)}
            onClick={() => void change()}
          >
            Export in parts
          </button>
        )}
      </div>
      <p className="text-[12px] text-muted">
        {background
          ? "For larger teams, export in parts. You can leave this page while the worker prepares your files. Downloads expire 24 hours after you start."
          : "Exporting in parts requires private S3 storage."}
      </p>
      {error && (
        <div role="alert" className="text-danger">
          {error}{" "}
          <button
            type="button"
            className={link}
            onClick={() => {
              setError("");
              refresh((n) => n + 1);
            }}
          >
            Refresh
          </button>
        </div>
      )}
      {runs.map((run) => {
        const missing = run.parts.reduce(
          (total, p) => total + p.summary.missingFiles,
          0,
        );
        const issues = run.parts.reduce(
          (total, p) => total + p.summary.issues,
          0,
        );
        const action = active(run) ? "Cancel" : "Remove";
        return (
          <div
            key={run.id}
            className="space-y-2 rounded-lg border border-separator bg-surface p-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div aria-live="polite">
                <strong>
                  {active(run)
                    ? run.status === "queued"
                      ? "Queued"
                      : "Preparing " + run.phase
                    : run.status === "completed"
                      ? "Ready"
                      : "Failed"}
                </strong>{" "}
                · {issues} issues · {run.parts.length} parts
              </div>
              {confirm === run.id ? (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    className="text-danger"
                    onClick={() => void change(run.id)}
                  >
                    {action} export and delete files
                  </button>
                  <button
                    type="button"
                    className={style}
                    onClick={() => setConfirm(null)}
                  >
                    Keep
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  className={style}
                  onClick={() => setConfirm(run.id)}
                >
                  {action}
                </button>
              )}
            </div>
            <p className="text-[12px] text-muted">
              {time(run.createdAt)} ·{" "}
              {run.includeArchived ? "Includes archived work" : "Active work"} ·
              Expires {time(run.expiresAt)}
            </p>
            {run.error && (
              <p role="alert" className="text-danger">
                {run.error}
              </p>
            )}
            {missing > 0 && (
              <p className="text-warning">
                {missing} files could not be packaged. See the file listings in
                the archive.
              </p>
            )}
            {run.status === "completed" && (
              <ul className="space-y-2">
                <li>
                  <a
                    className={link}
                    href={base + "/" + run.id + "?manifest=1"}
                  >
                    Download manifest and checksums
                  </a>
                </li>
                {run.parts.map((part) => (
                  <li key={part.number}>
                    <a
                      href={base + "/" + run.id + "?part=" + part.number}
                      className={link}
                    >
                      Download part {part.number} · {part.phase} ·{" "}
                      {(part.size / 1048576).toFixed(2)} MB
                    </a>
                    <details className="text-[12px] text-muted">
                      <summary className="cursor-pointer">SHA-256</summary>
                      <code className="break-all">{part.sha256}</code>
                    </details>
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
    </div>
  );
}
