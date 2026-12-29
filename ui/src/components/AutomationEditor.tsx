import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiFetch, type Team } from "../lib/api";
import { PRIORITIES, WORKFLOW_STATUSES, priorityLabel, statusLabel } from "./Icons";
import { Button } from "./UI";
import { useReportError, useToast } from "./Toast";

type Rule = {
  id: string;
  name: string;
  trigger: string;
  conditions: Record<string, unknown> | null;
  actions: Record<string, string>[];
  enabled: boolean;
  runCount: number;
};
type Preview = {
  matched: boolean;
  identifier: string;
  preview?: { priority: string; status: string; assigneeId: string | null };
};
const field = "w-full min-w-0 rounded-md border border-separator bg-surface px-2 py-1.5 text-xs";
const triggers = [
  "issue_created",
  "issue_updated",
  "status_changed",
  "comment_created",
  "label_added",
  "scheduled",
];
const priorities = PRIORITIES.map((p) => (
  <option key={p} value={p}>
    {priorityLabel(p)}
  </option>
));
const statuses = WORKFLOW_STATUSES.map((s) => (
  <option key={s} value={s}>
    {statusLabel(s)}
  </option>
));
const initial = { type: "set_priority", priority: "HIGH" };
const sample = { all: [{ titleContains: "bug" }, { any: [{ status: "TODO" }, { status: "BACKLOG" }] }] };
const predicates = {
  titleContains: "Title contains",
  status: "Status",
  priority: "Priority",
  assigneeId: "Assignee ID",
  all: "All of",
  any: "Any of",
  not: "Exclude",
};
type Condition = Record<string, unknown>;
const leaf = () => ({ titleContains: "" });
function object(value: unknown): value is Condition {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function editable(value: unknown, depth = 0): value is Condition {
  return depth <= 6 && object(value) && Object.entries(value).every(([key, item]) => {
    if (key === "intervalMinutes") return !depth && typeof item === "number";
    if (key === "all" || key === "any") return Array.isArray(item) && item.length > 0 && item.every(child => editable(child, depth + 1));
    if (key === "not") return editable(item, depth + 1);
    return Object.hasOwn(predicates, key) && typeof item === "string";
  });
}

function PredicateEditor({ value, change, depth = 0 }: {
  value: Condition;
  change: (next: Condition) => void;
  depth?: number;
}) {
  function set(key: string, next: unknown) {
    const updated = { ...value };
    if (next === undefined) delete updated[key];
    else updated[key] = next;
    change(updated);
  }
  return (
    <div className="min-w-0 space-y-2 rounded-lg border border-separator bg-background p-2">
      {Object.entries(value).map(([key, item]) => {
        if (key === "intervalMinutes") return (
          <label key={key} className="block">
            Run every (minutes)
            <input type="number" min={1} max={525600} className={field} value={Number(item) || ""}
              onChange={(e) => set(key, Number(e.target.value))} />
          </label>
        );
        const label = predicates[key as keyof typeof predicates];
        const children = Array.isArray(item) ? item as Condition[] : object(item) ? [item] : null;
        return (
          <div key={key} className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span>{label}</span>
              <Button type="button" size="xs" title={"Remove " + label} onClick={() => set(key, undefined)}>Remove</Button>
            </div>
            {children ? (
              <>
                {children.map((child, index) => (
                  <PredicateEditor key={index} value={child} depth={depth + 1} change={(next) => {
                    if (key === "not") return set(key, Object.keys(next).length ? next : undefined);
                    const updated = children.map((old, i) => i === index ? next : old).filter(entry => Object.keys(entry).length);
                    set(key, updated.length ? updated : undefined);
                  }} />
                ))}
                {key !== "not" && <Button type="button" size="xs" onClick={() => set(key, [...children, leaf()])}>
                  Add alternative to {label.toLowerCase()}
                </Button>}
              </>
            ) : key === "status" || key === "priority" ? (
              <select aria-label={label} className={field} value={String(item)} onChange={(e) => set(key, e.target.value)}>
                {key === "status" ? statuses : priorities}
              </select>
            ) : (
              <input aria-label={label} className={field} value={String(item)} maxLength={500}
                onChange={(e) => set(key, e.target.value)} />
            )}
          </div>
        );
      })}
      <select className={field} aria-label={"Add condition at level " + (depth + 1)} value=""
        onChange={(e) => {
          const key = e.target.value;
          if (!key) return;
          const initialValue = key === "status" ? "TODO" : key === "priority" ? "HIGH"
            : key === "not" ? leaf() : key === "all" || key === "any" ? [leaf()] : "";
          set(key, initialValue);
        }}>
        <option value="">Add condition…</option>
        {Object.entries(predicates).filter(([key]) => !(key in value)
          && (depth < 6 || !["any", "all", "not"].includes(key))).map(([key, label]) =>
          <option key={key} value={key}>{label}</option>)}
      </select>
    </div>
  );
}

function conditionTree(raw: string) {
  try {
    const value: unknown = JSON.parse(raw);
    return editable(value) ? value : null;
  } catch {
    return null;
  }
}

export function AutomationEditor({ team, rules }: { team: Team; rules: Rule[] }) {
  const base = "/api/teams/" + team.id + "/automations";
  const [current, choose] = useState("");
  const [name, setName] = useState("");
  const [trigger, setTrigger] = useState("issue_created");
  const [conditions, setConditions] = useState("{}");
  const [actions, setActions] = useState<Record<string, string>[]>([initial]);
  const [issue, setIssue] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState("");
  const client = useQueryClient();
  const report = useReportError();
  const { toast } = useToast();
  function edit(rule?: Rule) {
    choose(rule?.id ?? "");
    setName(rule?.name ?? "");
    setTrigger(rule?.trigger ?? "issue_created");
    setConditions(JSON.stringify(rule?.conditions ?? {}, null, 2));
    setActions(rule?.actions ?? [initial]);
    setPreview(null);
    setIssue("");
    setError("");
  }
  const change = useMutation({
    mutationFn: ({
      path,
      method,
      body,
    }: {
      path: string;
      method: string;
      body?: unknown;
      reset?: boolean;
    }) => apiFetch(base + path, { method, body: body ? JSON.stringify(body) : undefined }),
    onError: report,
    onSuccess: (_, vars) => {
      if (vars.reset) edit();
      void client.invalidateQueries({ queryKey: ["automations", team.id] });
      toast({ title: "Automations updated", tone: "success" });
    },
  });
  const simulate = useMutation({
    mutationFn: (body: unknown) =>
      apiFetch<Preview>(base + "/simulate", { method: "POST", body: JSON.stringify(body) }),
    onSuccess: (result) => setPreview(result),
    onError: report,
  });
  const tree = conditionTree(conditions);
  const busy = simulate.isPending || change.isPending;
  function submit(dryRun: boolean) {
    setError("");
    setPreview(null);
    try {
      const group = JSON.parse(conditions);
      if (!group || typeof group !== "object" || Array.isArray(group)) throw new Error();
      const body = { name, trigger, conditions: group, actions };
      if (dryRun) simulate.mutate({ ...body, issueId: issue.trim() });
      else
        change.mutate({
          path: current ? "/" + current : "",
          method: current ? "PATCH" : "POST",
          body,
          reset: true,
        });
    } catch {
      setError("Enter a condition object with valid JSON. Use {} to match every issue.");
    }
  }
  function move(index: number, delta: number) {
    const order = rules.map((r) => r.id);
    const target = index + delta;
    [order[index], order[target]] = [order[target], order[index]];
    change.mutate({ path: "/order", method: "PUT", body: order });
  }
  return (
    <section className="space-y-4 rounded-lg border border-separator bg-background p-5 text-xs">
      <h2 className="text-sm font-semibold">Automations</h2>
      <p className="text-muted">
        Rules run from top to bottom. Later rules see changes made by earlier ones.
      </p>
      {rules.map((rule, i) => (
        <div
          className="flex flex-wrap items-center gap-2 rounded-lg border border-separator bg-surface p-3"
          key={rule.id}
        >
          <button type="button" className="min-w-0 flex-1 text-left" onClick={() => edit(rule)}>
            <strong>
              {i + 1}. {rule.name}
            </strong>
            <span className="block text-muted">
              {rule.trigger.replaceAll("_", " ")} · {rule.runCount} runs
            </span>
          </button>
          <Button
            size="xs"
            disabled={!i || busy}
            aria-label={"Move " + rule.name + " up"}
            onClick={() => move(i, -1)}
          >
            ↑
          </Button>
          <Button
            size="xs"
            disabled={i + 1 === rules.length || busy}
            aria-label={"Move " + rule.name + " down"}
            onClick={() => move(i, 1)}
          >
            ↓
          </Button>
          <Button size="xs" disabled={busy} onClick={() => edit(rule)}>
            Edit
          </Button>
          <Button
            size="xs"
            disabled={busy}
            onClick={() =>
              change.mutate({ path: "/" + rule.id, method: "PATCH", body: { enabled: !rule.enabled } })
            }
          >
            {rule.enabled ? "Pause" : "Resume"}
          </Button>
          <Button
            size="xs"
            disabled={busy}
            variant="danger"
            onClick={() => {
              if (window.confirm("Delete " + rule.name + "?"))
                change.mutate({ method: "DELETE", path: "/" + rule.id, reset: current === rule.id });
            }}
          >
            Delete
          </Button>
        </div>
      ))}
      <form
        className="space-y-3 border-t border-separator pt-3"
        onChange={() => setPreview(null)}
        onSubmit={(e) => {
          e.preventDefault();
          submit(false);
        }}
      >
        <fieldset disabled={busy} className="space-y-3">
          <div className="grid gap-2 sm:grid-cols-2">
            <label>
              Rule name
              <input
                className={field}
                required
                aria-label="Automation name"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <label>
              Trigger
              <select
                className={field}
                aria-label="Trigger"
                value={trigger}
                onChange={(e) => {
                  setTrigger(e.target.value);
                  try {
                    const next = JSON.parse(conditions);
                    if (e.target.value === "scheduled") next.intervalMinutes ??= 60;
                    else delete next.intervalMinutes;
                    setConditions(JSON.stringify(next, null, 2));
                  } catch {
                    /* preserve edit */
                  }
                }}
              >
                {triggers.map((t) => (
                  <option value={t} key={t}>
                    {t.replaceAll("_", " ")}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <details open={conditions !== "{}"}>
            <summary className="cursor-pointer font-medium">
              Conditions {conditions === "{}" ? "· All active issues" : ""}
            </summary>
            {tree && <PredicateEditor value={tree} change={(next) => {
              setPreview(null);
              setConditions(JSON.stringify(next, null, 2));
            }} />}
            <p className="my-2 text-muted">
              Group conditions with all, any or not. Match titleContains, priority, status or assigneeId.
              Scheduled rules need intervalMinutes.
            </p>
            <textarea
              className={field + " font-mono"}
              rows={5}
              aria-label="Rule conditions"
              value={conditions}
              onChange={(e) => setConditions(e.target.value)}
            />
            <Button
              size="xs"
              onClick={() => {
                setPreview(null);
                setConditions(
                  JSON.stringify(
                    { ...sample, ...(trigger === "scheduled" ? { intervalMinutes: 60 } : {}) },
                    null,
                    2,
                  ),
                );
              }}
            >
              Use nested example
            </Button>
          </details>
          {actions.map((a, i) => {
            const replace = (next: Record<string, string>) =>
              setActions(actions.map((row, j) => (j === i ? next : row)));
            const key =
              a.type === "add_label"
                ? "labelId"
                : a.type === "set_assignee"
                  ? "assigneeId"
                  : a.type === "set_status"
                    ? "status"
                    : "priority";
            return (
              <div className="flex gap-2" key={i}>
                <select
                  aria-label={"Action " + (i + 1)}
                  className={field}
                  value={a.type}
                  onChange={(e) => {
                    const type = e.target.value;
                    replace(
                      type === "set_priority"
                        ? initial
                        : type === "set_status"
                          ? { type, status: "TODO" }
                          : { type },
                    );
                  }}
                >
                  <option value="set_priority">Set priority</option>
                  <option value="set_status">Set status</option>
                  <option value="set_assignee">Assign member</option>
                  <option value="add_label">Add label</option>
                </select>
                {key === "priority" || key === "status" ? (
                  <select
                    aria-label={"Value " + (i + 1)}
                    className={field}
                    value={a[key]}
                    onChange={(e) => replace({ ...a, [key]: e.target.value })}
                  >
                    {key === "priority" ? priorities : statuses}
                  </select>
                ) : (
                  <input
                    className={field}
                    required
                    value={a[key] ?? ""}
                    placeholder={key === "labelId" ? "Label ID" : "Member user ID"}
                    aria-label={key}
                    onChange={(e) => replace({ ...a, [key]: e.target.value })}
                  />
                )}
                <Button
                  disabled={actions.length === 1}
                  onClick={() => {
                    setPreview(null);
                    setActions(actions.filter((_, j) => i !== j));
                  }}
                >
                  Remove
                </Button>
              </div>
            );
          })}
          <Button
            size="xs"
            disabled={actions.length >= 20}
            onClick={() => {
              setPreview(null);
              setActions([...actions, initial]);
            }}
          >
            Add action
          </Button>
          <div className="flex items-center gap-2">
            <input
              className={field}
              aria-label="Preview issue"
              placeholder="Issue key for preview"
              value={issue}
              onChange={(e) => setIssue(e.target.value)}
            />
            <Button loading={simulate.isPending} disabled={!issue.trim()} onClick={() => submit(true)}>
              Preview changes
            </Button>
          </div>
          {preview && (
            <p role="status" className="rounded-md bg-surface p-2">
              {preview.identifier} ·{" "}
              {preview.matched && preview.preview
                ? statusLabel(preview.preview.status) +
                  " · " +
                  priorityLabel(preview.preview.priority) +
                  " · " +
                  (preview.preview.assigneeId ?? "Unassigned") +
                  " · " +
                  actions.length +
                  " actions would run"
                : "No match"}
            </p>
          )}
          {error && (
            <p role="alert" className="text-danger">
              {error}
            </p>
          )}
          <div className="flex gap-2">
            <Button type="submit" variant="primary" loading={change.isPending}>
              {current ? "Save changes" : "Add rule"}
            </Button>
            {current && <Button onClick={() => edit()}>Cancel edit</Button>}
          </div>
        </fieldset>
      </form>
    </section>
  );
}
