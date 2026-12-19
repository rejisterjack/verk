"use client";

import type { ImportRunView } from "@/lib/services/import-run";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";

type Plan = {
  manifest?: {
    organization: { name: string };
    team: { name: string; key: string; visibility: string };
  };
  issues: number;
  states: { name: string; type: string }[];
  issuesByState: Record<string, number>;
  creators: number;
  creatorsNotMembers: number;
  /** Who they are, when the source says. Nobody is invited for them (G04). */
  peopleNotMembers?: { name: string | null; email: string | null }[];
  existingIssues: number;
  importedEarlier: number;
  freshTeam: boolean;
};

const STAGE_TEXT: Record<string, string> = {
  plan: "Counting what Linear has",
  states: "Importing workflow states",
  labels: "Importing labels",
  cycles: "Importing cycles",
  projects: "Importing projects, milestones and documents",
  users: "Matching the team's members",
  issues: "Importing issues",
  links: "Linking parents and relations",
  templates: "Importing issue templates",
  views: "Importing saved views",
  inventory: "Comparing team records",
  reconcile: "Checking the import against Linear",
  done: "Finished",
};

const STATUS_TEXT: Record<string, string> = {
  queued: "Queued",
  planned: "Planned",
  running: "Importing",
  paused: "Paused",
  completed: "Imported",
  partial: "Imported with gaps",
  failed: "Failed",
  cancelled: "Cancelled",
};

const ACTION_CLASS =
  "inline-flex h-8 items-center rounded-md border border-separator bg-surface px-3 text-[12px] font-medium text-foreground transition-colors hover:bg-default";

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-lg border border-separator/70 bg-surface/60 px-3 py-2">
      <dd className="text-[16px] font-semibold tabular-nums text-foreground">
        {value}
      </dd>
      <dt className="text-[11px] text-muted">{label}</dt>
    </div>
  );
}

/**
 * One import run as it stands. While the run is queued or running, the panel asks the server
 * for its next step every few seconds, so an import moves along while somebody watches it.
 */
export function ImportRunPanel({
  run: initial,
  poll,
  control,
  canRetry,
}: {
  run: ImportRunView;
  poll: (runId: string) => Promise<ImportRunView | null>;
  control: (
    runId: string,
    action: "pause" | "cancel" | "resume" | "retry" | "restart",
    key?: string,
  ) => Promise<{ error?: string; id?: string }>;
  canRetry: boolean;
}) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [notice, setNotice] = useState("");
  const [run, setRun] = useState(initial);
  function perform(
    action: Parameters<typeof control>[1],
    form?: HTMLFormElement,
  ) {
    if (busy) return;
    if (
      action === "cancel" &&
      !window.confirm(
        "Cancel this run and remove its stored Linear key? Imported records will remain.",
      )
    )
      return;
    const key = form
      ? String(new FormData(form).get("apiKey") ?? "")
      : undefined;
    setNotice("");
    start(async () => {
      try {
        const result = await control(run.id, action, key);
        if (result.error) {
          setNotice(result.error);
          return;
        }
        form?.reset();
        if (result.id && result.id !== run.id)
          router.push("?run=" + encodeURIComponent(result.id));
        else router.refresh();
      } catch {
        setNotice(
          "The run could not be updated. Refresh to see its current state.",
        );
      }
    });
  }
  const active = run.status === "queued" || run.status === "running";

  useEffect(() => {
    setRun(initial);
  }, [initial]);

  useEffect(() => {
    if (!active || busy) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    async function tick() {
      try {
        const next = await poll(run.id);
        if (stopped) return;
        if (!next) {
          setNotice("This import is unavailable.");
          return;
        }
        setNotice("");
        setRun(next);
        if (!["running", "queued"].includes(next.status)) {
          router.refresh();
          return;
        }
      } catch {
        if (!stopped)
          setNotice("Connection interrupted. Retrying automatically…");
      }
      if (!stopped) timer = setTimeout(tick, 3500);
    }
    timer = setTimeout(tick, 3500);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [active, busy, poll, router, run.id]);

  const counts = run.counts ?? {};
  const planned = Number(counts.deltaPlanned ?? counts.planned ?? 0);
  const imported = Number(counts.issues ?? 0);
  const percent = ["completed", "partial", "planned"].includes(run.status)
    ? 100
    : planned > 0
      ? Math.min(
          100,
          Math.round((Number(counts.issuesSeen ?? imported) / planned) * 100),
        )
      : 0;
  const errors = Array.isArray(run.report?.errors)
    ? (run.report.errors as string[])
    : [];
  const plan = run.report?.plan as Plan | undefined;
  const dryRun = Boolean(run.report?.dryRun);
  // A run whose final check found nothing missing, out of date or gone says so (2.31).
  const verified =
    run.status === "completed" &&
    !errors.length &&
    (run.report?.reconciliation as { clean?: boolean } | undefined)?.clean ===
      true;
  const n = (key: string) => Number(counts[key] ?? 0);

  return (
    <section
      aria-live="polite"
      className="space-y-4 rounded-xl border border-separator bg-overlay p-5 shadow-sm"
      data-import-run={run.id}
      data-import-status={run.status}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-[14px] font-semibold text-foreground">
            {dryRun
              ? "Dry run"
              : run.report?.delta
                ? "Incremental import"
                : "Import"}{" "}
            · {STATUS_TEXT[run.status] ?? run.status}
            {verified ? " · checked against Linear" : ""}
            {active ? `: ${STAGE_TEXT[run.stage] ?? run.stage}` : ""}
          </h2>
          <p className="text-[12px] text-muted">
            Started {new Date(run.createdAt).toLocaleString()}
            {run.finishedAt
              ? ` · finished ${new Date(run.finishedAt).toLocaleString()}`
              : ""}
          </p>
        </div>
        {canRetry && (active || run.status === "paused") && (
          <div className="flex gap-2">
            {active && (
              <button
                className={ACTION_CLASS}
                type="button"
                disabled={busy}
                onClick={() => perform("pause")}
              >
                Pause
              </button>
            )}
            <button
              className={ACTION_CLASS}
              type="button"
              disabled={busy}
              onClick={() => perform("cancel")}
            >
              Cancel
            </button>
          </div>
        )}
      </div>
      {notice && (
        <p role="alert" className="text-xs text-danger">
          {notice}
        </p>
      )}
      {canRetry && !active && run.source === "linear-api" && (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const button = (event.nativeEvent as SubmitEvent).submitter;
            const action =
              button?.getAttribute("value") ??
              (run.status === "paused"
                ? "resume"
                : run.status === "failed"
                  ? "retry"
                  : "restart");
            if (
              action === "retry" ||
              action === "resume" ||
              action === "restart"
            )
              perform(action, event.currentTarget);
          }}
        >
          <label className="grid min-w-48 flex-1 gap-1 text-xs text-muted">
            {run.status === "paused"
              ? "Replacement key (optional)"
              : "Linear API key"}
            <input
              disabled={busy}
              required={run.status !== "paused"}
              className="h-8 rounded-md border border-separator bg-background px-2 text-foreground"
              name="apiKey"
              autoComplete="off"
              type="password"
              maxLength={32768}
            />
          </label>
          {run.status === "paused" ? (
            <button
              className={ACTION_CLASS}
              disabled={busy}
              type="submit"
              value="resume"
            >
              Resume
            </button>
          ) : (
            <>
              {run.status === "failed" && (
                <button
                  className={ACTION_CLASS}
                  disabled={busy}
                  type="submit"
                  value="retry"
                >
                  Retry from last step
                </button>
              )}
              <button
                className={ACTION_CLASS}
                disabled={busy}
                type="submit"
                value="restart"
              >
                {dryRun ? "Repeat dry run" : "Restart from beginning"}
              </button>
            </>
          )}
          <p className="basis-full text-xs text-muted">
            {run.status === "paused"
              ? "Resume uses the stored key unless you replace it."
              : "Restart creates a new run. Imported records and earlier reports remain. No invitations are sent."}
          </p>
        </form>
      )}
      <div
        aria-valuemax={100}
        aria-valuemin={0}
        aria-valuenow={percent}
        className="h-1.5 w-full overflow-hidden rounded-full bg-default"
        role="progressbar"
      >
        <div
          className="h-full bg-accent transition-[width] duration-500"
          style={{ width: `${percent}%` }}
        />
      </div>

      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat
          label={
            run.report?.delta
              ? "Changed since checkpoint"
              : dryRun
                ? "Issues in Linear"
                : "Planned"
          }
          value={planned}
        />
        <Stat label="Imported" value={imported} />
        <Stat label="Updated" value={n("updated")} />
        <Stat label="Conflicts" value={n("conflicts")} />
        <Stat label="Kept their number" value={n("preserved")} />
        <Stat label="Already here" value={n("skipped")} />
        <Stat label="Comments" value={n("comments")} />
        <Stat label="Links" value={n("links")} />
        <Stat label="Relations" value={n("relations")} />
        <Stat label="Sub-issues" value={n("parents")} />
      </dl>

      <p className="text-[12px] text-muted">
        {n("statesCreated")} states · {n("labels")} labels · {n("cycles")}{" "}
        cycles · {n("projects")} projects · {n("milestones")} milestones ·{" "}
        {n("documents")} documents · {n("views")} views · {n("templates")}{" "}
        templates
        {n("membersInvited") > 0
          ? ` · ${n("membersInvited")} people invited`
          : ""}
      </p>

      {active && run.resumeAt && (
        <p className="text-[12px] text-muted">
          Next attempt {new Date(run.resumeAt).toLocaleString()}
        </p>
      )}
      {n("sourceRequests") > 0 && (
        <p className="text-[12px] text-muted">
          {n("sourceRequests")} source requests · {n("complexity")} reported
          complexity points · {n("historicalReactions")} read-only reactions
        </p>
      )}
      {run.report?.inventory && (
        <details className="text-[12px] text-muted">
          <summary className="cursor-pointer font-medium text-foreground">
            Source comparison
          </summary>
          <ul className="mt-2 space-y-1">
            {Object.entries(run.report.inventory).map(([kind, row]) => (
              <li key={kind}>
                {kind} · {row.source} in Linear · {row.missing} missing here ·{" "}
                {row.added} added · {row.changed} changed · {row.removed}{" "}
                removed
              </li>
            ))}
          </ul>
        </details>
      )}
      {run.error ? (
        <p className="text-[13px] text-danger">{run.error}</p>
      ) : null}

      {plan ? (
        <div className="space-y-2 text-[12px]">
          <p className="text-muted">
            {plan.manifest && (
              <span className="block font-medium">
                {plan.manifest.organization.name} · {plan.manifest.team.name} (
                {plan.manifest.team.key}) · {plan.manifest.team.visibility}
              </span>
            )}
            {plan.issues} issues in {plan.states.length} workflow states.{" "}
            {plan.creators} creators, {plan.creatorsNotMembers} without an
            account here (their issues keep their name; nobody is invited for
            them).
            {plan.peopleNotMembers?.length
              ? ` Without an account: ${plan.peopleNotMembers
                  .slice(0, 8)
                  .map((who) => who.name ?? who.email ?? "Unknown")
                  .join(", ")}${
                  plan.peopleNotMembers.length > 8
                    ? ` and ${plan.peopleNotMembers.length - 8} more`
                    : ""
                }.`
              : ""}{" "}
            {plan.existingIssues > 0
              ? `${plan.existingIssues} issues already in this team, ${plan.importedEarlier} from an earlier import.`
              : "This team is empty, so every issue keeps its number."}
          </p>
          <div className="grid gap-1 sm:grid-cols-2">
            {plan.states.map((state) => (
              <div
                key={state.name}
                className="flex items-center justify-between gap-2 rounded-md border border-separator/70 px-2 py-1"
              >
                <span className="truncate text-foreground">
                  {state.name}
                  <span className="ml-1.5 text-[11px] text-muted">
                    {state.type}
                  </span>
                </span>
                <span className="tabular-nums text-muted">
                  {plan.issuesByState[state.name] ?? 0}
                </span>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {errors.length ? (
        <details className="text-[12px]">
          <summary className="cursor-pointer text-muted">
            {errors.length}
            {errors.length === 50 ? " or more" : ""} notes
          </summary>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-warning">
            {errors.slice(0, 20).map((error) => (
              <li key={error}>{error}</li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}
