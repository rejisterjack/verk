"use client";

import { Button, Checkbox, Input, Label, TextField } from "@heroui/react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { SelectField } from "@/components/ui/select-field";
import {
  createAutomationAction,
  deleteAutomationAction,
  toggleAutomationAction,
} from "@/lib/actions/automations";
import { TRIGGERS } from "@/lib/automations";

type Named = { id: string; name: string };
type Row = {
  id: string;
  name: string;
  enabled: boolean;
  trigger: string;
  summary: string;
  runCount: number;
  lastRunAt: string | null;
};
type Options = {
  members: { id: string; name: string | null; email: string }[];
  labels: Named[];
  cycles: Named[];
  projects: Named[];
};

const STATUSES = [
  ["BACKLOG", "Backlog"],
  ["TODO", "Todo"],
  ["IN_PROGRESS", "In progress"],
  ["DONE", "Done"],
  ["CANCELLED", "Cancelled"],
] as const;
const PRIORITIES = [
  ["URGENT", "Urgent"],
  ["HIGH", "High"],
  ["MEDIUM", "Medium"],
  ["LOW", "Low"],
  ["NONE", "No priority"],
] as const;

const COND_FIELDS = [
  { id: "status", label: "Status" },
  { id: "priority", label: "Priority" },
  { id: "assignee", label: "Assignee" },
  { id: "label", label: "Label" },
  { id: "project", label: "Project" },
  { id: "title", label: "Title contains" },
] as const;

const ACTION_TYPES = [
  ["set_status", "Set status"],
  ["set_priority", "Set priority"],
  ["set_assignee", "Assign to"],
  ["add_label", "Add label"],
  ["remove_label", "Remove label"],
  ["set_cycle", "Move to cycle"],
  ["set_project", "Move to project"],
  ["add_comment", "Add comment"],
  ["notify", "Notify"],
] as const;

type CondDraft = { field: string; op: string; value: string };
type ActionDraft = { type: string; value: string };

const compactInput = "!h-8 !min-h-8 !px-2.5 !py-0 !text-[13px] leading-none";

/** The rows of an action's value picker for the given action type. */
function valueOptions(type: string, options: Options): [string, string][] {
  switch (type) {
    case "set_status":
      return STATUSES.map(([v, l]) => [v, l]);
    case "set_priority":
      return PRIORITIES.map(([v, l]) => [v, l]);
    case "set_assignee":
      return [
        ["", "Nobody"],
        ...options.members.map((m): [string, string] => [
          m.id,
          m.name ?? m.email,
        ]),
      ];
    case "notify":
      return options.members.map((m): [string, string] => [
        m.id,
        m.name ?? m.email,
      ]);
    case "add_label":
    case "remove_label":
      return options.labels.map((l): [string, string] => [l.id, l.name]);
    case "set_cycle":
      return [
        ["", "No cycle"],
        ...options.cycles.map((c): [string, string] => [c.id, c.name]),
      ];
    case "set_project":
      return [
        ["", "No project"],
        ...options.projects.map((p): [string, string] => [p.id, p.name]),
      ];
    default:
      return [];
  }
}

function buildAction(draft: ActionDraft) {
  switch (draft.type) {
    case "set_status":
      return { type: "set_status", status: draft.value };
    case "set_priority":
      return { type: "set_priority", priority: draft.value };
    case "set_assignee":
      return { type: "set_assignee", assigneeId: draft.value || null };
    case "add_label":
    case "remove_label":
      return { type: draft.type, labelId: draft.value };
    case "set_cycle":
      return { type: "set_cycle", cycleId: draft.value || null };
    case "set_project":
      return { type: "set_project", projectId: draft.value || null };
    case "add_comment":
      return { type: "add_comment", body: draft.value };
    case "notify":
      return { type: "notify", userId: draft.value };
    default:
      return { type: draft.type };
  }
}

export function AutomationsSettings({
  teamSlug,
  automations,
  options,
}: {
  teamSlug: string;
  automations: Row[];
  options: Options;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [trigger, setTrigger] = useState<string>(TRIGGERS[0].id);
  const [conds, setConds] = useState<CondDraft[]>([]);
  const [acts, setActs] = useState<ActionDraft[]>([
    { type: "set_priority", value: "HIGH" },
  ]);

  function condValues(field: string): [string, string][] {
    switch (field) {
      case "status":
        return STATUSES.map(([v, l]) => [v, l]);
      case "priority":
        return PRIORITIES.map(([v, l]) => [v, l]);
      case "assignee":
        return options.members.map((m): [string, string] => [
          m.id,
          m.name ?? m.email,
        ]);
      case "label":
        return options.labels.map((l): [string, string] => [l.id, l.name]);
      case "project":
        return options.projects.map((p): [string, string] => [p.id, p.name]);
      default:
        return [];
    }
  }

  function save() {
    setError(null);
    startTransition(async () => {
      const result = await createAutomationAction(teamSlug, {
        name,
        trigger,
        conditions: conds.map((c) => ({
          field: c.field,
          // Label conditions use "includes any"; the rest are plain "is" / "contains".
          op:
            c.field === "label"
              ? "includes_any"
              : c.field === "title"
                ? "contains"
                : "is",
          value: c.value,
        })),
        actions: acts.map(buildAction),
      });

      if ("error" in result) {
        setError(result.error ?? "Could not save");

        return;
      }
      setName("");
      setConds([]);
      setActs([{ type: "set_priority", value: "HIGH" }]);
      router.refresh();
    });
  }

  function toggle(id: string, enabled: boolean) {
    startTransition(async () => {
      const result = await toggleAutomationAction(teamSlug, id, enabled);

      if ("error" in result) setError(result.error ?? "Could not update");
      else router.refresh();
    });
  }

  function remove(id: string) {
    if (!window.confirm("Delete this automation?")) return;
    startTransition(async () => {
      const result = await deleteAutomationAction(teamSlug, id);

      if ("error" in result) setError(result.error ?? "Could not delete");
      else router.refresh();
    });
  }

  return (
    <div className="space-y-6 text-sm">
      <section>
        {automations.length === 0 ? (
          <div className="rounded-xl border border-dashed border-separator bg-overlay px-4 py-6 text-center shadow-xs">
            <p className="text-[13px] font-medium text-foreground">
              No automations yet
            </p>
            <p className="mt-1 text-[12px] text-muted">
              Create your first rule below to automatically assign, prioritize,
              or tag incoming issues.
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-separator rounded-xl border border-separator bg-overlay shadow-sm">
            {automations.map((rule) => (
              <li key={rule.id} className="flex items-start gap-3 px-3 py-2.5">
                <Checkbox
                  aria-label={`Enable ${rule.name}`}
                  className="mt-1"
                  isDisabled={pending}
                  isSelected={rule.enabled}
                  onChange={(checked) => toggle(rule.id, checked)}
                >
                  <Checkbox.Content>
                    <Checkbox.Control>
                      <Checkbox.Indicator />
                    </Checkbox.Control>
                  </Checkbox.Content>
                </Checkbox>
                <div className="min-w-0 flex-1">
                  <p
                    className={
                      rule.enabled ? "font-medium" : "font-medium text-muted"
                    }
                  >
                    {rule.name}
                  </p>
                  <p className="text-[12px] text-muted">{rule.summary}</p>
                  <p className="text-[11px] text-muted">
                    Ran {rule.runCount} time{rule.runCount === 1 ? "" : "s"}
                    {rule.lastRunAt
                      ? ` · last ${rule.lastRunAt.slice(0, 16).replace("T", " ")}`
                      : ""}
                  </p>
                </div>
                <Button
                  className="text-xs text-danger"
                  isDisabled={pending}
                  size="sm"
                  variant="ghost"
                  onPress={() => remove(rule.id)}
                >
                  Delete
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-3 rounded-xl border border-separator bg-overlay p-5 shadow-sm">
        <h2 className="text-[13px] font-semibold text-foreground">
          New automation
        </h2>
        <TextField className="w-full" value={name} onChange={setName}>
          <Label className="sr-only !text-[12px]">Automation name</Label>
          <Input
            className={compactInput}
            maxLength={100}
            placeholder="Name, for example: Urgent bugs go to triage"
          />
        </TextField>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-muted">When</span>
          <SelectField
            hideLabel
            aria-label="Trigger"
            className="w-full sm:w-56"
            fullWidth={false}
            label="Trigger"
            options={TRIGGERS.map((t) => ({ id: t.id, label: t.label }))}
            size="sm"
            value={trigger}
            onChange={(key) => setTrigger(String(key ?? ""))}
          />
        </div>

        <div className="space-y-2">
          <p className="text-muted">
            And the issue matches {conds.length ? "all of" : "(any issue)"}
          </p>
          {conds.map((cond, index) => (
            <div key={index} className="flex flex-wrap items-center gap-2">
              <SelectField
                hideLabel
                aria-label="Condition field"
                className="w-40"
                fullWidth={false}
                label="Condition field"
                options={COND_FIELDS.map((f) => ({ id: f.id, label: f.label }))}
                size="sm"
                value={cond.field}
                onChange={(key) =>
                  setConds((list) =>
                    list.map((c, i) =>
                      i === index
                        ? { field: String(key ?? ""), op: "is", value: "" }
                        : c,
                    ),
                  )
                }
              />
              {cond.field === "title" ? (
                <TextField
                  aria-label="Title text"
                  className="w-full sm:w-56"
                  value={cond.value}
                  onChange={(value) =>
                    setConds((list) =>
                      list.map((c, i) => (i === index ? { ...c, value } : c)),
                    )
                  }
                >
                  <Label className="sr-only">Title text</Label>
                  <Input className={compactInput} />
                </TextField>
              ) : (
                <SelectField
                  hideLabel
                  aria-label="Condition value"
                  className="w-full sm:w-48"
                  fullWidth={false}
                  label="Condition value"
                  options={[
                    { id: "", label: "Choose…" },
                    ...condValues(cond.field).map(([value, label]) => ({
                      id: value,
                      label,
                    })),
                  ]}
                  size="sm"
                  value={cond.value}
                  onChange={(key) =>
                    setConds((list) =>
                      list.map((c, i) =>
                        i === index ? { ...c, value: String(key ?? "") } : c,
                      ),
                    )
                  }
                />
              )}
              <Button
                className="text-xs text-muted hover:text-foreground"
                size="sm"
                variant="ghost"
                onPress={() =>
                  setConds((list) => list.filter((_, i) => i !== index))
                }
              >
                Remove
              </Button>
            </div>
          ))}
          <Button
            className="text-[12px] text-accent hover:underline"
            size="sm"
            variant="ghost"
            onPress={() =>
              setConds((list) => [
                ...list,
                { field: "status", op: "is", value: "" },
              ])
            }
          >
            + Add condition
          </Button>
        </div>

        <div className="space-y-2">
          <p className="text-muted">Then</p>
          {acts.map((act, index) => (
            <div key={index} className="flex flex-wrap items-center gap-2">
              <SelectField
                hideLabel
                aria-label="Action"
                className="w-40"
                fullWidth={false}
                label="Action"
                options={ACTION_TYPES.map(([id, label]) => ({ id, label }))}
                size="sm"
                value={act.type}
                onChange={(key) =>
                  setActs((list) =>
                    list.map((a, i) =>
                      i === index ? { type: String(key ?? ""), value: "" } : a,
                    ),
                  )
                }
              />
              {act.type === "add_comment" ? (
                <TextField
                  aria-label="Comment text"
                  className="min-w-60 flex-1"
                  maxLength={2000}
                  value={act.value}
                  onChange={(value) =>
                    setActs((list) =>
                      list.map((a, i) => (i === index ? { ...a, value } : a)),
                    )
                  }
                >
                  <Label className="sr-only">Comment text</Label>
                  <Input className={compactInput} placeholder="Comment text" />
                </TextField>
              ) : (
                <SelectField
                  hideLabel
                  aria-label="Action value"
                  className="w-full sm:w-48"
                  fullWidth={false}
                  label="Action value"
                  options={[
                    ...(["set_assignee", "set_cycle", "set_project"].includes(
                      act.type,
                    )
                      ? []
                      : [{ id: "", label: "Choose…" }]),
                    ...valueOptions(act.type, options).map(
                      ([value, label]) => ({
                        id: value,
                        label,
                      }),
                    ),
                  ]}
                  size="sm"
                  value={act.value}
                  onChange={(key) =>
                    setActs((list) =>
                      list.map((a, i) =>
                        i === index ? { ...a, value: String(key ?? "") } : a,
                      ),
                    )
                  }
                />
              )}
              {acts.length > 1 ? (
                <Button
                  className="text-xs text-muted hover:text-foreground"
                  size="sm"
                  variant="ghost"
                  onPress={() =>
                    setActs((list) => list.filter((_, i) => i !== index))
                  }
                >
                  Remove
                </Button>
              ) : null}
            </div>
          ))}
          {acts.length < 5 ? (
            <Button
              className="text-[12px] text-accent hover:underline"
              size="sm"
              variant="ghost"
              onPress={() =>
                setActs((list) => [...list, { type: "set_status", value: "" }])
              }
            >
              + Add action
            </Button>
          ) : null}
        </div>

        {error ? <p className="text-danger">{error}</p> : null}
        <Button
          className="h-8 text-[12px]"
          isDisabled={pending || !name.trim()}
          size="sm"
          onPress={save}
        >
          {pending ? "Saving…" : "Create automation"}
        </Button>
      </section>
    </div>
  );
}
