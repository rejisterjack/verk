"use client";

import { Button, Input } from "@heroui/react";
import clsx from "clsx";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";

import { SelectField } from "@/components/ui/select-field";
import { saveFilterViewAction } from "@/lib/actions/views";
import {
  FILTER_SPEC,
  type Condition,
  type Filter,
  type FilterField,
  type FilterOp,
  type FilterValue,
  isGroup,
  MAX_FILTER_CONDITIONS,
} from "@/lib/issue-filter";
import {
  addCondition,
  addGroup,
  BUILDER_FIELDS,
  cleanFilter,
  countConditions,
  describeFilter,
  EMPTY_FILTER,
  isDateOp,
  isDayCountOp,
  isMultiOp,
  isNoValueOp,
  type Path,
  removeNode,
  toggleGroupOp,
  updateNode,
  withField,
  withOp,
} from "@/lib/issue-filter-edit";

type Named = { id: string; name: string };
export type FilterOptions = {
  members: { id: string; name: string | null; email: string }[];
  projects: Named[];
  cycles: Named[];
  milestones: Named[];
  workflows: Named[];
  labels: { id: string; name: string; color?: string }[];
};

const OP_LABELS: Record<FilterOp, string> = {
  is: "is",
  is_not: "is not",
  in: "is any of",
  not_in: "is none of",
  is_empty: "is empty",
  is_not_empty: "is not empty",
  includes_any: "includes any of",
  includes_all: "includes all of",
  includes_none: "includes none of",
  contains: "contains",
  not_contains: "does not contain",
  gt: "is greater than",
  gte: "is at least",
  lt: "is less than",
  lte: "is at most",
  before: "is before",
  after: "is after",
  on: "is on",
  within_last: "in the last",
  within_next: "in the next",
  older_than: "is older than",
};

const ENUM_LABELS: Record<string, string> = {
  BACKLOG: "Backlog",
  TODO: "Todo",
  IN_PROGRESS: "In progress",
  DONE: "Done",
  CANCELLED: "Canceled",
  NONE: "None",
  URGENT: "Urgent",
  HIGH: "High",
  MEDIUM: "Medium",
  LOW: "Low",
};

/** Compact 28px styling so HeroUI inputs match the filter row height. */
const compactInput = "!h-7 !min-h-7 !px-2.5 !py-0 text-[12px] leading-none";

function toggleIn(list: string[], id: string): string[] {
  return list.includes(id) ? list.filter((item) => item !== id) : [...list, id];
}

function ValueEditor({
  condition,
  options,
  onChange,
}: {
  condition: Condition;
  options: FilterOptions;
  onChange: (value: FilterValue) => void;
}) {
  const { field, op } = condition;
  const spec = FILTER_SPEC[field];
  const value = condition.value;
  const label = `${spec.label} value`;

  if (isNoValueOp(op)) return null;

  if (isDayCountOp(op)) {
    return (
      <span className="inline-flex items-center gap-1 text-[12px] text-muted">
        <Input
          aria-label="Number of days"
          className={`${compactInput} w-16`}
          max={3650}
          min={1}
          type="number"
          value={typeof value === "number" ? value : 7}
          onChange={(e) => onChange(Number(e.target.value) || 1)}
        />
        days
      </span>
    );
  }
  if (isDateOp(op)) {
    return (
      <Input
        aria-label={label}
        className={`${compactInput} w-36`}
        type="date"
        value={typeof value === "string" ? value : ""}
        onChange={(e) => onChange(e.target.value)}
      />
    );
  }

  // Lists of ids or enums: a row of toggle chips.
  if (isMultiOp(op)) {
    const chosen = Array.isArray(value) ? value : [];
    const choices: { id: string; label: string }[] =
      spec.kind === "labels"
        ? options.labels.map((l) => ({ id: l.id, label: l.name }))
        : spec.kind === "enum"
          ? (spec.options ?? []).map((o) => ({
              id: o,
              label: ENUM_LABELS[o] ?? o,
            }))
          : spec.kind === "person"
            ? [
                { id: "me", label: "Me" },
                ...options.members.map((m) => ({
                  id: m.id,
                  label: m.name ?? m.email,
                })),
              ]
            : optionsFor(field, options);

    return (
      <span
        aria-label={label}
        className="inline-flex flex-wrap gap-1"
        role="group"
      >
        {choices.map((choice) => {
          const on = chosen.includes(choice.id);

          return (
            <Button
              key={choice.id}
              aria-pressed={on}
              className={clsx(
                "h-auto rounded-full border px-2 py-0.5 text-[11px]",
                on
                  ? "border-accent bg-accent/10 text-foreground"
                  : "border-separator text-muted",
              )}
              size="sm"
              variant="ghost"
              onPress={() => onChange(toggleIn(chosen, choice.id))}
            >
              {choice.label}
            </Button>
          );
        })}
        {choices.length === 0 ? (
          <span className="text-[11px] text-muted">Nothing to choose from</span>
        ) : null}
      </span>
    );
  }

  switch (spec.kind) {
    case "enum":
      return (
        <SelectField
          hideLabel
          aria-label={label}
          className="w-36"
          fullWidth={false}
          label={label}
          options={(spec.options ?? []).map((o) => ({
            id: o,
            label: ENUM_LABELS[o] ?? o,
          }))}
          placeholder="Choose…"
          size="sm"
          value={String(value ?? "")}
          onChange={(key) => {
            if (key != null) onChange(String(key));
          }}
        />
      );
    case "person":
      return (
        <SelectField
          hideLabel
          aria-label={label}
          className="w-40"
          fullWidth={false}
          label={label}
          options={[
            { id: "me", label: "Me" },
            ...options.members.map((m) => ({
              id: m.id,
              label: m.name ?? m.email,
            })),
          ]}
          placeholder="Choose…"
          size="sm"
          value={String(value ?? "me")}
          onChange={(key) => {
            if (key != null) onChange(String(key));
          }}
        />
      );
    case "ref": {
      const choices = optionsFor(field, options);

      return (
        <SelectField
          hideLabel
          aria-label={label}
          className="w-40"
          fullWidth={false}
          label={label}
          options={[
            ...(field === "cycle"
              ? [{ id: "active", label: "Active cycle" }]
              : []),
            ...choices.map((c) => ({ id: c.id, label: c.label })),
          ]}
          placeholder="Choose…"
          size="sm"
          value={String(value ?? "")}
          onChange={(key) => {
            if (key != null) onChange(String(key));
          }}
        />
      );
    }
    case "number":
      return (
        <Input
          aria-label={label}
          className={`${compactInput} w-20`}
          min={0}
          type="number"
          value={typeof value === "number" ? value : 0}
          onChange={(e) =>
            onChange(Math.max(0, Math.floor(Number(e.target.value) || 0)))
          }
        />
      );
    case "bool":
      return (
        <SelectField
          hideLabel
          aria-label={label}
          className="w-24"
          fullWidth={false}
          label={label}
          options={[
            { id: "yes", label: "Yes" },
            { id: "no", label: "No" },
          ]}
          placeholder="Choose…"
          size="sm"
          value={value === false ? "no" : "yes"}
          onChange={(key) => {
            if (key != null) onChange(String(key) === "yes");
          }}
        />
      );
    default:
      return (
        <Input
          aria-label={label}
          className={`${compactInput} w-40`}
          maxLength={200}
          placeholder={field === "label_group" ? "Group name" : "Text"}
          type="text"
          value={typeof value === "string" ? value : ""}
          onChange={(e) => onChange(e.target.value)}
        />
      );
  }
}

function optionsFor(field: FilterField, options: FilterOptions) {
  const list: Named[] =
    field === "project"
      ? options.projects
      : field === "cycle"
        ? options.cycles
        : field === "milestone"
          ? options.milestones
          : field === "workflow_status"
            ? options.workflows
            : [];

  return list.map((item) => ({ id: item.id, label: item.name }));
}

function Node({
  node,
  path,
  root,
  options,
  onChange,
}: {
  node: Filter;
  path: Path;
  root: Filter;
  options: FilterOptions;
  onChange: (next: Filter) => void;
}) {
  if (isGroup(node)) {
    const isRoot = path.length === 0;

    return (
      <div
        className={
          isRoot
            ? "space-y-2"
            : "space-y-2 rounded-md border border-separator p-2"
        }
      >
        {node.rules.length > 1 || !isRoot ? (
          <div className="flex items-center gap-2 text-[12px] text-muted">
            Match
            <Button
              aria-label={`Match ${node.op === "and" ? "all" : "any"} of these. Click to switch`}
              className="h-6 px-2 text-[12px] font-medium"
              size="sm"
              variant="outline"
              onPress={() => onChange(toggleGroupOp(root, path))}
            >
              {node.op === "and" ? "all" : "any"}
            </Button>
            of the following
            {isRoot ? null : (
              <Button
                aria-label="Remove group"
                className="ml-auto h-6 px-1 text-[12px] text-muted hover:text-danger"
                size="sm"
                variant="ghost"
                onPress={() => onChange(removeNode(root, path))}
              >
                Remove group
              </Button>
            )}
          </div>
        ) : null}
        {node.rules.map((rule, index) => (
          <Node
            key={index}
            node={rule}
            options={options}
            path={[...path, index]}
            root={root}
            onChange={onChange}
          />
        ))}
        <div className="flex gap-3 text-[12px]">
          <Button
            className="h-6 px-1 text-[12px] text-accent hover:underline disabled:opacity-40"
            isDisabled={countConditions(root) >= MAX_FILTER_CONDITIONS}
            size="sm"
            variant="ghost"
            onPress={() => onChange(addCondition(root, path))}
          >
            + Add filter
          </Button>
          <Button
            className="h-6 px-1 text-[12px] text-muted hover:text-foreground"
            size="sm"
            variant="ghost"
            onPress={() => onChange(addGroup(root, path))}
          >
            + Add group
          </Button>
        </div>
      </div>
    );
  }

  const spec = FILTER_SPEC[node.field];

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <SelectField
        hideLabel
        aria-label="Field"
        className="w-36"
        fullWidth={false}
        label="Field"
        options={BUILDER_FIELDS.map((f) => ({
          id: f,
          label: FILTER_SPEC[f].label,
        }))}
        placeholder="Field"
        size="sm"
        value={node.field}
        onChange={(key) => {
          if (key == null) return;
          onChange(
            updateNode(root, path, withField(node, String(key) as FilterField)),
          );
        }}
      />
      <SelectField
        hideLabel
        aria-label="Condition"
        className="w-36"
        fullWidth={false}
        label="Condition"
        options={spec.ops.map((op) => ({ id: op, label: OP_LABELS[op] }))}
        placeholder="Condition"
        size="sm"
        value={node.op}
        onChange={(key) => {
          if (key == null) return;
          onChange(
            updateNode(root, path, withOp(node, String(key) as FilterOp)),
          );
        }}
      />
      <ValueEditor
        condition={node}
        options={options}
        onChange={(value) =>
          onChange(updateNode(root, path, { ...node, value } as Condition))
        }
      />
      <Button
        aria-label="Remove filter"
        className="ml-auto h-6 w-6 min-w-0 text-[12px] text-muted hover:text-danger"
        size="sm"
        variant="ghost"
        onPress={() => onChange(removeNode(root, path))}
      >
        ✕
      </Button>
    </div>
  );
}

/**
 * Advanced filter editor for the issues page. "Apply" puts the filter in the URL
 * (`?filter=<json>`), so it can be shared and bookmarked; "Save as view" stores it.
 */
export function FilterBuilder({
  teamSlug,
  initial,
  options,
  canSave,
  error,
}: {
  teamSlug: string;
  initial: Filter | null;
  options: FilterOptions;
  canSave: boolean;
  error?: string | null;
}) {
  const router = useRouter();
  const params = useSearchParams();
  const [open, setOpen] = useState(Boolean(error));
  const [draft, setDraft] = useState<Filter>(initial ?? EMPTY_FILTER);
  const [viewName, setViewName] = useState("");
  const [message, setMessage] = useState<string | null>(error ?? null);
  const [pending, setPending] = useState(false);
  const active = cleanFilter(initial ?? EMPTY_FILTER);
  const count = active ? countConditions(active) : 0;

  // "Advanced filters…" in the quick-filter popover opens this builder, so the
  // toolbar keeps a single filter entry like Linear's funnel menu.
  useEffect(() => {
    const openHandler = () => setOpen(true);

    window.addEventListener("verk:open-filter-builder", openHandler);

    return () =>
      window.removeEventListener("verk:open-filter-builder", openHandler);
  }, []);

  function go(next: Filter | null) {
    const query = new URLSearchParams(params.toString());

    query.delete("view");
    if (next) query.set("filter", JSON.stringify(next));
    else query.delete("filter");
    const qs = query.toString();

    router.push(`/t/${teamSlug}/issues${qs ? `?${qs}` : ""}`);
  }

  function apply() {
    const cleaned = cleanFilter(draft);

    setMessage(null);
    go(cleaned);
    setOpen(false);
  }

  async function saveView() {
    const cleaned = cleanFilter(draft);

    if (!cleaned) {
      setMessage("Add at least one filter first");

      return;
    }
    setPending(true);
    setMessage(null);
    const result = await saveFilterViewAction(teamSlug, {
      name: viewName,
      filter: cleaned,
      layout: params.get("layout") === "board" ? "BOARD" : "LIST",
    });

    setPending(false);
    if ("error" in result && result.error) {
      setMessage(result.error);

      return;
    }
    setViewName("");
    setMessage("View saved");
    router.refresh();
  }

  return (
    <div className="relative">
      {count > 0 || open ? (
        <Button
          aria-expanded={open}
          className={clsx(
            "h-7 rounded-md px-2.5 text-[12px]",
            count ? "border-accent text-accent" : "text-muted",
          )}
          size="sm"
          variant="outline"
          onPress={() => setOpen((value) => !value)}
        >
          Filters{count ? ` · ${count}` : ""}
        </Button>
      ) : null}
      {open ? (
        <div
          aria-label="Filter builder"
          className="absolute left-0 top-full z-30 mt-1 w-[min(44rem,calc(100vw-2rem))] space-y-3 rounded-lg border border-separator bg-surface p-3 shadow-lg"
          role="dialog"
        >
          <Node
            node={draft}
            options={options}
            path={[]}
            root={draft}
            onChange={setDraft}
          />
          {draft && countConditions(draft) === 0 ? (
            <p className="text-[12px] text-muted">
              No filters yet. Add one to narrow the list.
            </p>
          ) : (
            <p className="text-[12px] text-muted">
              {describeFilter(cleanFilter(draft))}
            </p>
          )}
          {message ? (
            <p className="text-[12px] text-danger" role="status">
              {message}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center gap-2 border-t border-separator pt-3">
            <Button className="h-7 px-3 text-[12px]" size="sm" onPress={apply}>
              Apply
            </Button>
            <Button
              className="h-7 px-3 text-[12px]"
              size="sm"
              variant="outline"
              onPress={() => {
                setDraft(EMPTY_FILTER);
                go(null);
                setOpen(false);
              }}
            >
              Clear
            </Button>
            {canSave ? (
              <span className="flex w-full items-center gap-1 sm:ml-auto sm:w-auto">
                <Input
                  aria-label="View name"
                  className={`${compactInput} w-36`}
                  maxLength={80}
                  placeholder="Save as view…"
                  value={viewName}
                  onChange={(e) => setViewName(e.target.value)}
                />
                <Button
                  className="h-7 px-2 text-[12px]"
                  isDisabled={pending || !viewName.trim()}
                  size="sm"
                  variant="outline"
                  onPress={() => void saveView()}
                >
                  Save
                </Button>
              </span>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
