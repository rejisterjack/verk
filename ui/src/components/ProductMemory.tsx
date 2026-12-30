import { acceptanceItems, defaultIntent } from "../lib/handoff";
import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, type Team, type Issue, userMessage } from "../lib/api";
import { invalidateAgentWork, usageSummary, type Usage } from "../lib/agentResults";
import { Badge, Button, CopyButton, LoadError } from "./UI";
import { Dialog } from "./Dialog";

type Decision = {
  id: string;
  critical: boolean;
  conflicting: boolean;
  topic: string;
  component: string;
  statement: string;
  rationale: string;
  status: "accepted" | "proposed" | "superseded" | "rejected";
  issueId: string;
  title: string;
  identifier: string;
  resultId: string | null;
  verdict: string | null;
  createdAt: number;
  reviewedAt: number | null;
  expiresAt: number | null;
  reviewNote: string;
  stale: boolean;
  conflictId: string | null;
  conflictStatement: string | null;
  replacesId: string | null;
  replacedById: string | null;
};
type Session = Usage & {
  sessionId: string;
  state: "submitted" | "active" | "released" | "expired";
  resultId: string | null;
  issueId: string;
  number: number;
  title: string;
  createdAt: number;
  summary: string;
  progress: string[];
  agentName: string;
  tests: string;
  risks: string;
  branch: string;
  commit: string;
  decision: string | null;
  note: string | null;
};
type Step = { title: string; description: string; dependsOn: number[] };
type Plan = {
  id: string;
  issueId: string;
  title: string;
  stale: boolean;
  steps: Step[];
  createdIssues: string[];
  status: string;
};
type Memory = { decisions: Decision[]; sessions: Session[]; plans: Plan[] };
type Tab = "Sessions" | "Decisions" | "Task plans";
type Entry = Pick<Decision, "topic" | "component" | "statement" | "rationale" | "issueId"> & {
  resultId?: string;
};
const field =
  "mt-1 w-full rounded-md border border-separator bg-field-background px-2 py-1.5 text-[13px] text-foreground";
const card = "space-y-2 rounded-lg border border-separator bg-overlay p-3 text-[13px] [overflow-wrap:anywhere]";
const caption = "text-[12px] leading-relaxed text-muted";
const date = (ms: number) => new Date(ms).toLocaleDateString();

function suggestedSteps(issue: Issue): Step[] {
  const checklist = acceptanceItems(issue.description);
  if (defaultIntent(issue.title) === "verify") {
    return (checklist.length ? checklist : ["Confirm the test environment", "Verify expected behavior", "Record evidence and untested cases"]).map((title, i) => ({
      title: title.slice(0, 160),
      description: "Verify " + issue.identifier + " without edits. Record expected and observed results, environment and any unavailable devices.",
      dependsOn: i ? [i] : [],
    }));
  }
  const titles = checklist.length
    ? [...new Set(checklist)].slice(0, 12)
    : ["Define acceptance criteria", "Implement the change", "Verify the result"];
  return titles.map((title, i) => ({
    title: (checklist.length ? title : `${title} · ${issue.title}`).slice(0, 160),
    description: checklist.length
      ? `Complete and verify this requirement from ${issue.identifier}.`
      : [
          `List expected behavior and edge cases for ${issue.identifier}. Specify how to verify each case.`,
          `Implement ${issue.identifier} against the agreed criteria and add regression coverage.`,
          `Run the checks agreed for ${issue.identifier}. Attach outcomes, remaining risks and any follow-up work.`,
        ][i],
    dependsOn: i ? [i] : [],
  }));
}

function SessionCapture({ session, propose, team, onClose }: {
  session: Session; propose: (entry: Entry) => void; team: Team; onClose: () => void;
}) {
  const state =
    session.state !== "submitted" ? { active: "In progress", released: "Released", expired: "Lease expired" }[session.state] :
    session.decision === "accept"
      ? "Accepted"
      : session.decision === "request_changes"
        ? "Changes requested"
        : "Awaiting review";
  const notes = [
    [session.resultId ? "Outcome" : "Last update", session.summary],
    ["Progress", session.progress.join("\n")],
    ["Branch", session.branch],
    ["Commit", session.commit],
    ["Reported checks", session.tests],
    ["Reported usage", usageSummary(session)],
    ["Risks", session.risks],
    ["Review", session.note],
  ].filter(([, value]) => value);
  return (
    <article className={card}>
      <p className={caption}>
        {session.agentName} · {date(session.createdAt)} · {state}
      </p>
      <h3 className="font-semibold">
        <Link to={`/t/${team.slug}/issues?issue=${encodeURIComponent(session.issueId)}`} className="text-accent hover:underline" onClick={onClose}>
          {team.key}-{session.number} · {session.title}
        </Link>
      </h3>
      {session.state !== "submitted" && <p className={caption}>
        {session.state === "active" ? "This run still holds its lease." :
          "No submission. Review progress and check for a newer claim before resuming."}
      </p>}
      {notes.map(([label, text]) => (
        <div key={label}>
          <p className={caption}>{label}</p>
          <p className="whitespace-pre-wrap">{text}</p>
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-2">
        <CopyButton
          label="Copy recap"
          value={[session.title, state, ...notes.map(([name, text]) => `${name} · ${text}`)].join("\n")}
        />
        {session.resultId && session.decision !== "request_changes" && (
          <Button
            size="xs"
            onClick={() =>
              propose({
                issueId: session.issueId,
                resultId: session.resultId ?? undefined,
                statement: session.summary.slice(0, 2400),
                topic: "",
                component: "",
                rationale: "",
              })
            }
          >
            Draft decision
          </Button>
        )}
      </div>
    </article>
  );
}

function PlanEditor({ issue, submit, busy }: { issue: Issue; submit: (steps: Step[]) => void; busy: boolean }) {
  const [steps, set] = useState(() => suggestedSteps(issue));
  const update = (i: number, patch: Partial<Step>) =>
    set(steps.map((step, n) => (n === i ? { ...step, ...patch } : step)));
  return (
    <form
      className={card}
      onSubmit={(e) => {
        e.preventDefault();
        submit(steps);
      }}
    >
      <h3 className="font-semibold">Plan dependent tasks</h3>
      <p className={caption}>
        Start with unchecked requirements or edit the suggested steps. Remove dependencies to work in parallel.
        Review the draft before creating any issues.
      </p>
      {steps.map((step, i) => (
        <fieldset className="min-w-0 space-y-2 border-t border-separator pt-2" key={i}>
          <legend className="pr-1 font-medium">Task {i + 1}</legend>
          <label className="block">
            Title
            <input
              className={field}
              maxLength={160}
              required
              value={step.title}
              onChange={(e) => update(i, { title: e.target.value })}
            />
          </label>
          <label className="block">
            Acceptance criteria
            <textarea
              className={field}
              rows={2}
              maxLength={4000}
              required
              value={step.description}
              onChange={(e) => update(i, { description: e.target.value })}
            />
          </label>
          {i > 0 && <p className={caption}>Wait for</p>}
          {steps.slice(0, i).map((earlier, n) => (
            <label className="flex items-baseline gap-2" key={n}>
              <input
                type="checkbox"
                checked={step.dependsOn.includes(n + 1)}
                onChange={(e) =>
                  update(i, {
                    dependsOn: e.target.checked
                      ? [...step.dependsOn, n + 1]
                      : step.dependsOn.filter((k) => k !== n + 1),
                  })
                }
              />
              {n + 1}. {earlier.title}
            </label>
          ))}
        </fieldset>
      ))}
      <div className="flex flex-wrap gap-2">
        <Button
          disabled={steps.length >= 12}
          onClick={() => set([...steps, { title: "", description: "", dependsOn: [steps.length] }])}
        >
          Add task
        </Button>
        <Button disabled={steps.length < 2} onClick={() => set(steps.slice(0, -1))}>
          Remove last
        </Button>
        <Button variant="primary" type="submit" loading={busy}>
          Save plan for review
        </Button>
      </div>
    </form>
  );
}

export function ProductMemory({ team, issue, onClose }: { team: Team; issue?: Issue; onClose: () => void }) {
  const qc = useQueryClient();
  const [tab, setTab] = useState<Tab>(issue ? "Sessions" : "Decisions");
  const [draft, setDraft] = useState<Entry | null>(null);
  const [planning, setPlanning] = useState(false);
  const [component, setComponent] = useState("");
  const [attentionOnly, setAttentionOnly] = useState(false);
  const [confirm, setConfirm] = useState<string | null>(null);
  const admin = team.role === "OWNER" || team.role === "ADMIN";
  const base = `/api/teams/${team.id}/memory`;
  const query = useQuery({
    queryKey: ["memory", team.id, issue?.id],
    queryFn: () => apiFetch<Memory>(base + (issue ? "?issue=" + encodeURIComponent(issue.id) : "")),
    refetchInterval: 30_000,
  });
  const mutation = useMutation({
    mutationFn: ({ path, body }: { path: string; body: object }) =>
      apiFetch(base + path, { method: "POST", body: JSON.stringify(body) }),
    onSuccess: () => {
      setDraft(null);
      setPlanning(false);
      setConfirm(null);
    },
    onSettled: async () => {
      invalidateAgentWork(qc, team.id);
      await qc.invalidateQueries({ queryKey: ["memory", team.id] });
    },
    onError: () => {
      /* Keep draft on screen. */
    },
  });
  const data = query.data;
  const needsAttention = (d: Decision) =>
    d.status === "proposed" || (d.status === "accepted" && (d.conflicting || d.stale));
  const decisions = (data?.decisions ?? []).filter(d =>
    (!attentionOnly || needsAttention(d)) && d.component.toLowerCase().includes(component.trim().toLowerCase())
  );
  const busy = mutation.isPending;
  const propose = (entry: Entry) => {
    setTab("Decisions");
    setDraft(entry);
    setConfirm(null);
  };
  const issueUrl = (id: string) => `/t/${team.slug}/issues?issue=${encodeURIComponent(id)}`;
  return (
    <Dialog title={issue ? `${issue.identifier} · Session & decisions` : "Product memory"} onClose={onClose}>
      <div className="space-y-3">
        <div className="flex flex-wrap gap-1">
          {(["Sessions", "Decisions", "Task plans"] as const).map((key) => (
            <Button
              aria-pressed={tab === key}
              variant={tab === key ? "primary" : "ghost"}
              key={key}
              onClick={() => {
                setTab(key);
                setConfirm(null);
              }}
            >
              {key}
            </Button>
          ))}
        </div>
        {query.isPending && <p role="status">Loading product memory…</p>}
        {query.isError && <LoadError query={query} />}
        {mutation.isError && (
          <p role="alert" className="text-danger">
            {userMessage(mutation.error)}
          </p>
        )}
        {data && tab === "Sessions" && (
          <>
            <p className={caption}>
              The latest 25 sessions include work in progress, expired and released claims, and submitted results.
              Usage appears when the agent reports it.
            </p>
            {!data.sessions.length && <p>No sessions yet. A new claim starts a recap here.</p>}
            {data.sessions.map((s) => (
              <SessionCapture key={s.sessionId} session={s} propose={propose} team={team} onClose={onClose} />
            ))}
          </>
        )}
        {data && tab === "Decisions" && (
          <>
            <p className={caption}>
              Decisions apply to the source project or the team if no project is set. Use the same topic to
              propose a replacement. Only accepted, unexpired decisions guide agents.
            </p>
            {data.decisions.length > 0 && (
              <div className="space-y-2 rounded-lg bg-surface p-3 text-[12px]">
                <p>{data.decisions.filter(needsAttention).length} need review · {data.decisions.filter(d => d.stale).length} stale · {data.decisions.filter(d => d.critical && d.status === "accepted" && !d.stale).length} critical</p>
                <input className={field} aria-label="Filter decisions by component" placeholder="Filter by component" value={component} onChange={e => setComponent(e.target.value)} />
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={attentionOnly} onChange={e => setAttentionOnly(e.target.checked)} />
                  Only proposals, stale guidance and conflicts
                </label>
              </div>
            )}
            {issue && !draft && (
              <Button
                onClick={() =>
                  propose({ issueId: issue.id, topic: "", component: "", statement: "", rationale: "" })
                }
              >
                Propose decision
              </Button>
            )}
            {draft && (
              <form
                className={card}
                onSubmit={(e) => {
                  e.preventDefault();
                  const values = Object.fromEntries(new FormData(e.currentTarget));
                  if (!values.expiresAt) delete values.expiresAt;
                  mutation.mutate({
                    path: "",
                    body: { issue: draft.issueId, resultId: draft.resultId, ...values },
                  });
                }}
              >
                <label className="block">
                  Topic
                  <input required name="topic" maxLength={100} defaultValue={draft.topic} className={field} />
                </label>
                <label className="block">
                  Affected components
                  <input
                    required
                    name="component"
                    maxLength={200}
                    defaultValue={draft.component}
                    className={field}
                  />
                </label>
                <label className="block">
                  Decision
                  <textarea
                    required
                    name="statement"
                    rows={3}
                    maxLength={2400}
                    defaultValue={draft.statement}
                    className={field}
                  />
                </label>
                <label className="block">
                  Rationale
                  <textarea
                    required
                    name="rationale"
                    rows={2}
                    maxLength={2400}
                    defaultValue={draft.rationale}
                    className={field}
                  />
                </label>
                <label className="block">
                  Temporary until (optional, UTC)
                  <input type="date" name="expiresAt" className={field} />
                </label>
                <div className="flex gap-2">
                  <Button type="submit" variant="primary" loading={busy}>
                    Save proposal
                  </Button>
                  <Button onClick={() => setDraft(null)}>Cancel</Button>
                </div>
              </form>
            )}
            {!data.decisions.length && !draft && <p>No decisions yet. Open an issue to propose one.</p>}
            {Boolean(data.decisions.length) && !decisions.length && <p>No decisions match the filters.</p>}
            {decisions.map((d) => (
              <article key={d.id} className={card}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-semibold">{d.topic}</h3>
                  {d.critical && d.status === "accepted" && <Badge tone="accent">Critical</Badge>}
                  <Badge tone={d.stale ? "warning" : d.status === "accepted" ? "success" : "neutral"}>
                    {d.stale ? "Needs refresh" : d.status}
                  </Badge>
                </div>
                <p className={caption}>
                  {d.component} ·{" "}
                  <Link to={issueUrl(d.issueId)} onClick={onClose} className="text-accent underline">
                    {d.identifier}
                  </Link>{" "}
                  · {date(d.createdAt)}
                  {d.resultId && " · Agent submission"}
                </p>
                <p className="whitespace-pre-wrap">{d.statement}</p>
                <p className={caption}>Rationale · {d.rationale}</p>
                {d.expiresAt && <p className={caption}>Expires {new Date(d.expiresAt).toLocaleString()}</p>}
                {d.reviewedAt && (
                  <p className={caption}>
                    Reviewed {date(d.reviewedAt)} · {d.reviewNote || d.status}
                  </p>
                )}
                {d.replacesId && <p className={caption}>Replaces an earlier decision on this topic.</p>}
                {d.replacedById && (
                  <p className={caption}>
                    Replaced by{" "}
                    {data.decisions.find((n) => n.id === d.replacedById)?.statement ?? "a newer decision"}
                  </p>
                )}
                {d.conflictId && (
                  <p className="rounded-md bg-warning-soft p-2 text-warning-soft-foreground">
                    Existing decision on this topic · {d.conflictStatement}
                  </p>
                )}
                {!d.conflictId && d.conflicting && !d.stale && (d.status === "accepted" || d.status === "proposed") && (
                  <p className="rounded-md bg-warning-soft p-2 text-warning-soft-foreground">
                    Another proposal or decision differs on this topic. Check the source and scope before relying on it.
                  </p>
                )}
                {d.stale && (
                  <p className={caption}>
                    The source changed or this constraint expired. It is excluded from active guidance.
                  </p>
                )}
                {d.status === "proposed" && d.resultId && !d.verdict && (
                  <p className={caption}>Review and accept the source submission first.</p>
                )}
                {d.status === "proposed" &&
                  admin &&
                  (confirm === d.id ? (
                    <form
                      className="space-y-2"
                      onSubmit={(e) => {
                        e.preventDefault();
                        mutation.mutate({
                          path: "/decisions/" + d.id,
                          body: {
                            action: "accept",
                            replacesId: d.conflictId,
                            critical: new FormData(e.currentTarget).has("critical"),
                            note: new FormData(e.currentTarget).get("note"),
                          },
                        });
                      }}
                    >
                      <label className="flex items-start gap-2">
                        <input name="critical" type="checkbox" />
                        Critical requirement for all applicable issues. Changes require agents to refresh their context.
                      </label>
                      <label>
                        Review note
                        <input className={field} name="note" maxLength={1200} />
                      </label>
                      <div className="flex gap-2">
                        <Button type="submit" variant="primary" loading={busy}>
                          {d.conflictId ? "Confirm replacement" : "Confirm decision"}
                        </Button>
                        <Button onClick={() => setConfirm(null)}>Cancel</Button>
                      </div>
                    </form>
                  ) : (
                    <div className="flex gap-2">
                      <Button
                        disabled={busy || d.stale || Boolean(d.resultId && d.verdict !== "accept")}
                        onClick={() => setConfirm(d.id)}
                      >
                        {d.conflictId ? "Review replacement" : "Review decision"}
                      </Button>
                      <Button
                        disabled={busy}
                        onClick={() =>
                          mutation.mutate({ path: "/decisions/" + d.id, body: { action: "reject" } })
                        }
                      >
                        Reject
                      </Button>
                    </div>
                  ))}
                {!draft && (d.status === "accepted" || d.stale) && (
                  <Button
                    size="xs"
                    onClick={() =>
                      propose({
                        issueId: d.issueId,
                        topic: d.topic,
                        component: d.component,
                        statement: d.statement,
                        rationale: d.rationale,
                      })
                    }
                  >
                    Propose update
                  </Button>
                )}
              </article>
            ))}
          </>
        )}
        {data && tab === "Task plans" && (
          <>
            {issue && !planning && <Button onClick={() => setPlanning(true)}>Draft task plan</Button>}
            {issue && planning && (
              <PlanEditor
                issue={issue}
                busy={busy}
                submit={(steps) => mutation.mutate({ path: "/plans", body: { issue: issue.id, steps } })}
              />
            )}
            {!planning && !data.plans.length && (
              <p>No task plans yet. Draft one from an issue, or ask an agent to propose a plan.</p>
            )}
            {data.plans.map((p) => (
              <article key={p.id} className={card}>
                <h3 className="font-semibold">
                  {p.title} · {p.status}
                </h3>
                {p.steps.map((s, n) => (
                  <div key={n}>
                    <p className="font-medium">
                      {n + 1}.{" "}
                      {p.createdIssues[n] ? (
                        <Link
                          to={issueUrl(p.createdIssues[n])}
                          onClick={onClose}
                          className="text-accent underline"
                        >
                          {s.title}
                        </Link>
                      ) : (
                        s.title
                      )}
                    </p>
                    <p className={caption}>
                      {s.dependsOn.length
                        ? `Waits for task ${s.dependsOn.join(", ")}`
                        : "Can start independently"}
                    </p>
                    <p>{s.description}</p>
                  </div>
                ))}
                {p.status === "proposed" && p.stale && (
                  <p className="text-warning">Source changed. Prepare a new plan.</p>
                )}
                {p.status === "proposed" && admin && (
                  <div className="flex gap-2">
                    <Button
                      variant="primary"
                      disabled={busy || p.stale}
                      onClick={() => mutation.mutate({ path: "/plans/" + p.id, body: { action: "apply" } })}
                    >
                      Create {p.steps.length} subtasks
                    </Button>
                    <Button
                      disabled={busy}
                      onClick={() => mutation.mutate({ path: "/plans/" + p.id, body: { action: "reject" } })}
                    >
                      Reject
                    </Button>
                  </div>
                )}
              </article>
            ))}
          </>
        )}
      </div>
    </Dialog>
  );
}
