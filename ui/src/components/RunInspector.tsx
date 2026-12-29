import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { invokeTauri } from "../lib/api";
import { Button, CopyButton } from "./UI";

export type Run = {
  id: string;
  issue: string;
  branch: string;
  path: string;
  status: string;
  detail: string;
  report?: string;
  overlaps: string[];
  files: string[];
  trace: {
    label: string;
    base: string;
    startedAt: number;
    endedAt?: number;
    model?: string;
    resumes: number;
    events: [number, string][];
    inputTokens?: number;
    outputTokens?: number;
    review?: string;
    storageWarning: boolean;
    reviewing?: boolean;
    notes: { file: string; line: number; text: string }[];
    previous?: { startedAt: number; status: string; report?: string; review?: string }[];
  };
};
const field =
  "min-w-0 max-w-full rounded-md border border-separator bg-background p-1.5 text-[12px] text-foreground";
export function ModelField({
  value,
  change,
  label = "Codex model",
}: {
  value: string;
  change: (model: string) => void;
  label?: string;
}) {
  return (
    <label className="flex flex-wrap items-center gap-1">
      {label}
      <input
        placeholder="CLI default"
        value={value}
        className={field + " w-36"}
        maxLength={100}
        onChange={(e) => change(e.target.value.trim())}
      />
    </label>
  );
}
const stamp = (time: number) => new Date(time).toLocaleString();
const reportStyle = "max-h-52 overflow-y-auto whitespace-pre-wrap break-words rounded-md bg-background p-2";
export function RunInspector({ teamId, run, refresh }: { teamId?: string; run: Run; refresh: () => void }) {
  const { trace: t } = run;
  const [file, setFile] = useState("");
  const [line, setLine] = useState(0);
  const [note, setNote] = useState("");
  const [model, setModel] = useState("");
  const [patch, setPatch] = useState("");
  const action = useMutation({
    mutationFn: async (action: string) => {
      const value = await invokeTauri<string | boolean>("inspect_run", {
        teamId,
        runId: run.id,
        action,
        file,
        line,
        note,
        model,
      });
      if (value == null) throw Error("Desktop action unavailable.");
      if (action === "diff" && typeof value === "string") {
        setPatch(value || "No visible changes.");
        setLine(0);
      }
      if (action === "note" && value) {
        setNote("");
        setLine(0);
      }
      if (action === "refresh" || action === "cleanup") {
        setPatch("");
        setLine(0);
      }
      return value;
    },
    onSettled: refresh,
  });
  const busy = action.isPending;
  const active = ["Running", "Submitting", "Inspect changes"].includes(run.status);
  const notes = t.notes.map((n) => n.file + " · patch line " + n.line + " · " + n.text).join("\n");
  return (
    <>
      {t.storageWarning && (
        <p role="alert" className="text-danger">
          History could not be saved. Preserve your changes and check available storage.
        </p>
      )}
      <p className="break-words text-muted">
        {t.model || "CLI default"} · {stamp(t.startedAt)}
        {t.endedAt && " · " + Math.max(1, Math.round((t.endedAt - t.startedAt) / 1000)) + "s"}
        {t.inputTokens != null && " · " + t.inputTokens.toLocaleString() + " in"}
        {t.outputTokens != null && " · " + t.outputTokens.toLocaleString() + " out"}
        {t.resumes > 0 && " · Resumed " + t.resumes + "×"}
      </p>
      {run.report && run.status !== "Inspect changes" && (
        <details open={run.status === "Local review"}>
          <summary className="cursor-pointer">Run report</summary>
          <pre className={reportStyle}>{run.report}</pre>
          <CopyButton size="sm" label="Copy report" value={run.report} />
        </details>
      )}
      <details>
        <summary className="cursor-pointer">Activity · {t.events.length} events</summary>
        {t.previous?.map((p, i) => (
          <details key={i}>
            <summary>
              {stamp(p.startedAt)} · {p.status}
            </summary>
            <pre className={reportStyle}>
              {[p.report, p.review].filter(Boolean).join("\n") || "No report returned."}
            </pre>
          </details>
        ))}
        <ol>
          {t.events.map(([time, message], i) => (
            <li key={i}>
              <time className="text-muted">{stamp(time)}</time> {message}
            </li>
          ))}
        </ol>
        {!active && !t.reviewing && (
          <Button size="sm" disabled={busy} onClick={() => action.mutate("forget")}>
            Delete local run history
          </Button>
        )}
      </details>
      {run.path && (
        <details>
          <summary className="cursor-pointer font-medium">
            Inspect changes · {run.files.length} {run.files.length === 1 ? "file" : "files"}
          </summary>
          <div className="mt-2 space-y-2">
            <div className="flex flex-wrap gap-1">
              {[
                ["refresh", "Refresh files"],
                ["folder", "Open folder"],
                ["code", "VS Code"],
                ["cursor", "Cursor"],
              ].map(([op, label]) => (
                <Button key={op} size="sm" disabled={busy} onClick={() => action.mutate(op)}>
                  {label}
                </Button>
              ))}
            </div>
            {!!run.files.length && (
              <div className="flex flex-wrap gap-2">
                <select
                  className={field + " flex-1"}
                  aria-label="Changed file"
                  value={file}
                  disabled={busy}
                  onChange={(e) => {
                    setFile(e.target.value);
                    setPatch("");
                    setLine(0);
                    setNote("");
                  }}
                >
                  <option value="">Select a file</option>
                  {run.files.map((f) => (
                    <option key={f} value={f}>
                      {f}
                    </option>
                  ))}
                </select>
                <Button
                  size="sm"
                  disabled={busy || !run.files.includes(file)}
                  onClick={() => action.mutate("diff")}
                >
                  View patch
                </Button>
              </div>
            )}
            {patch && run.files.includes(file) && (
              <>
                <p className="text-muted">
                  Preview since {t.base.slice(0, 10)}. Select a patch line to annotate. Open the checkout for
                  the complete diff.
                </p>
                <div className="max-h-72 max-w-full overflow-auto rounded-md bg-background font-mono">
                  {patch
                    .split("\n")
                    .slice(0, 2000)
                    .map((v, i) => (
                      <button
                        type="button"
                        key={i}
                        disabled={busy}
                        onClick={() => setLine(i + 1)}
                        aria-pressed={line === i + 1}
                        className={
                          "block w-max min-w-full whitespace-pre px-1 text-left hover:underline aria-pressed:bg-accent-soft aria-pressed:text-accent-soft-foreground " +
                          (v.startsWith("+")
                            ? "bg-success-soft text-success-soft-foreground"
                            : v.startsWith("-")
                              ? "bg-danger-soft text-danger-soft-foreground"
                              : "")
                        }
                      >
                        <span className="inline-block w-10">{i + 1}</span>
                        {v}
                      </button>
                    ))}
                </div>
                {patch.split("\n").length > 2000 && <p>Showing the first 2,000 lines.</p>}
                {line > 0 && (
                  <div className="flex flex-wrap gap-2">
                    <input
                      aria-label="Local review note"
                      className={field + " flex-1"}
                      placeholder={"Local note on patch line " + line}
                      value={note}
                      maxLength={2000}
                      onChange={(e) => setNote(e.target.value)}
                    />
                    <Button size="sm" disabled={busy || !note.trim()} onClick={() => action.mutate("note")}>
                      Save note
                    </Button>
                  </div>
                )}
              </>
            )}
            {(!active || run.status === "Inspect changes") && (
              <div className="flex flex-wrap items-center gap-2">
                <ModelField value={model} change={setModel} label="Review model" />
                <Button
                  size="sm"
                  loading={busy && action.variables === "review"}
                  disabled={busy || t.reviewing}
                  onClick={() => action.mutate("review")}
                >
                  Read-only review
                </Button>
                {!active && (
                  <Button size="sm" disabled={busy || t.reviewing} onClick={() => action.mutate("cleanup")}>
                    Remove clean worktree
                  </Button>
                )}
              </div>
            )}
          </div>
        </details>
      )}
      {action.error && (
        <p role="alert" className="text-danger">
          {action.error instanceof Error ? action.error.message : String(action.error)}
        </p>
      )}
      {notes && (
        <details>
          <summary className="cursor-pointer">
            {t.notes.length} local {t.notes.length === 1 ? "note" : "notes"}
          </summary>
          <pre className={reportStyle}>{notes}</pre>
          <CopyButton size="sm" label="Copy notes" value={notes} />
        </details>
      )}
      {t.reviewing && <p role="status">Read-only review in progress…</p>}
      {t.review && (
        <details open>
          <summary className="cursor-pointer">Reviewer findings · verify against the current patch</summary>
          <pre className={reportStyle}>{t.review}</pre>
        </details>
      )}
    </>
  );
}
