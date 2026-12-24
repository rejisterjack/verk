"use client";

import type { IssueStatus } from "@/lib/generated/prisma/client";

import NextLink from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";

import { PriorityIcon, StatusIcon } from "@/components/status-chip";
import { useTeamKey } from "@/components/team-key-provider";
import { PRIORITY_LABELS, STATUS_LABELS } from "@/lib/labels";
import { formatIssueKey } from "@/lib/team-key";
import { useIssueView } from "./issue-view-context";

export type TableIssue = {
  id: string;
  number: number | null;
  title: string;
  status: string;
  priority: string;
  estimate?: string | null;
  dueDate?: string | null;
  createdAt?: string;
  projectName?: string | null;
  cycleName?: string | null;
  assigneeName?: string | null;
  assigneeId?: string | null;
  labels: { id: string; name: string }[];
};

const dayFormat = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  year: "numeric",
});

function day(value?: string | null) {
  return value ? dayFormat.format(new Date(value)) : "";
}

type SortKey =
  | "number"
  | "title"
  | "status"
  | "priority"
  | "assignee"
  | "project"
  | "cycle"
  | "due"
  | "created";

const COLUMNS: { key: SortKey | null; label: string }[] = [
  { key: "number", label: "ID" },
  { key: "title", label: "Title" },
  { key: "status", label: "Status" },
  { key: "priority", label: "Priority" },
  { key: "assignee", label: "Assignee" },
  { key: null, label: "Labels" },
  { key: "project", label: "Project" },
  { key: "cycle", label: "Cycle" },
  { key: null, label: "Estimate" },
  { key: "due", label: "Due" },
  { key: "created", label: "Created" },
];

const PRIORITY_RANK: Record<string, number> = {
  URGENT: 0,
  HIGH: 1,
  MEDIUM: 2,
  LOW: 3,
  NONE: 4,
};

function sortValue(issue: TableIssue, key: SortKey): number | string {
  switch (key) {
    case "number":
      return issue.number ?? 0;
    case "title":
      return issue.title.toLowerCase();
    case "status":
      return issue.status;
    case "priority":
      return PRIORITY_RANK[issue.priority] ?? 9;
    case "assignee":
      return (issue.assigneeName ?? "\uffff").toLowerCase();
    case "project":
      return (issue.projectName ?? "\uffff").toLowerCase();
    case "cycle":
      return (issue.cycleName ?? "\uffff").toLowerCase();
    case "due":
      return issue.dueDate
        ? Date.parse(issue.dueDate)
        : Number.MAX_SAFE_INTEGER;
    case "created":
      return issue.createdAt ? Date.parse(issue.createdAt) : 0;
  }
}

const SELECT_CLASS =
  "h-7 max-w-[9rem] rounded-md border border-transparent bg-transparent px-1.5 text-[12px] text-foreground hover:border-separator hover:bg-default focus-visible:border-accent focus-visible:outline-none";

/**
 * The Table layout: every loaded issue as one dense row, a column per property and the header
 * pinned while the rows scroll. Click a header to sort by it (again to reverse); status and
 * priority are edited in place, and the title opens the issue.
 */
export function IssuesTableView({
  issues: initial,
  members = [],
  teamId,
  teamSlug,
  readOnly = false,
}: {
  issues: TableIssue[];
  members?: { id: string; label: string }[];
  teamId: string;
  teamSlug: string;
  readOnly?: boolean;
}) {
  const teamKey = useTeamKey(teamSlug);
  const router = useRouter();
  const [edits, setEdits] = useState<Record<string, Partial<TableIssue>>>({});
  const [error, setError] = useState<string | null>(null);
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 } | null>(null);

  const rows = useMemo(() => {
    const merged = initial.map((issue) => ({ ...issue, ...edits[issue.id] }));

    if (!sort) return merged;

    return [...merged].sort((a, b) => {
      const av = sortValue(a, sort.key);
      const bv = sortValue(b, sort.key);

      if (av === bv) return 0;

      return (av < bv ? -1 : 1) * sort.dir;
    });
  }, [initial, edits, sort]);
  const {capture}=useIssueView(teamSlug,"table",rows,(_id,saved)=>{
    if(saved && COLUMNS.some(column=>column.key===saved.key)) setSort({key:saved.key as SortKey,dir:saved.dir});
  },sort);

  async function update(
    issue: TableIssue,
    field: "status" | "priority" | "assigneeId" | "dueDate",
    value: string | null,
    shown?: Partial<TableIssue>,
  ) {
    const previous = issue[field];

    setError(null);
    setEdits((prev) => ({
      ...prev,
      [issue.id]: { ...prev[issue.id], [field]: value, ...shown },
    }));
    const response = await fetch(`/api/teams/${teamId}/issues/${issue.id}`, {
      method: "PATCH",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ [field]: value }),
    }).catch(() => null);

    if (!response?.ok) {
      setEdits((prev) => ({
        ...prev,
        [issue.id]: { ...prev[issue.id], [field]: previous },
      }));
      setError(`Could not update ${formatIssueKey(teamKey, issue.number)}`);

      return;
    }
    router.refresh();
  }

  return (
    <div data-issue-view="table" onClickCapture={capture} className="verk-scroll-thin min-h-0 flex-1 overflow-auto">
      {error ? (
        <p className="px-3 py-1.5 text-[12px] text-danger" role="alert">
          {error}
        </p>
      ) : null}
      <table className="w-full min-w-[56rem] border-collapse text-left text-[12px]">
        <thead className="sticky top-0 z-10 bg-surface text-[11px] uppercase tracking-wide text-muted">
          <tr>
            {COLUMNS.map((column) => {
              const active = sort?.key === column.key;

              return (
                <th
                  key={column.label}
                  aria-sort={
                    active
                      ? sort!.dir === 1
                        ? "ascending"
                        : "descending"
                      : undefined
                  }
                  className="whitespace-nowrap border-b border-separator px-3 py-1.5 font-semibold"
                  scope="col"
                >
                  {column.key ? (
                    <button
                      className="inline-flex items-center gap-1 uppercase tracking-wide hover:text-foreground"
                      type="button"
                      onClick={() => {
                        const key = column.key!;

                        setSort((current) =>
                          current?.key === key
                            ? current.dir === 1
                              ? { key, dir: -1 }
                              : null
                            : { key, dir: 1 },
                        );
                      }}
                    >
                      {column.label}
                      {active ? (
                        <span aria-hidden>{sort!.dir === 1 ? "↑" : "↓"}</span>
                      ) : null}
                    </button>
                  ) : (
                    column.label
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody className="divide-y divide-separator">
          {rows.map((issue) => {
            const href =
              issue.number != null
                ? `/t/${teamSlug}/issues/${issue.number}`
                : `/t/${teamSlug}/issues/tmp/${issue.id}`;
            const key = formatIssueKey(teamKey, issue.number);

            return (
              <tr key={issue.id} className="h-8 hover:bg-default/50">
                <td className="whitespace-nowrap px-3 font-mono text-[11px] tabular-nums text-muted">
                  {key}
                </td>
                <td className="max-w-[22rem] truncate px-3 font-medium text-foreground">
                  <NextLink className="hover:text-accent" href={href}>
                    {issue.title}
                  </NextLink>
                </td>
                <td className="px-2">
                  <div className="flex items-center gap-1">
                    <StatusIcon status={issue.status as IssueStatus} />
                    <select
                      aria-label={`Status of ${key}`}
                      className={SELECT_CLASS}
                      disabled={readOnly}
                      value={issue.status}
                      onChange={(event) =>
                        void update(issue, "status", event.target.value)
                      }
                    >
                      {Object.entries(STATUS_LABELS).map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </div>
                </td>
                <td className="px-2">
                  <span className="inline-flex items-center gap-1">
                    <PriorityIcon priority={issue.priority as never} />
                    <select
                      aria-label={`Priority of ${key}`}
                      className={SELECT_CLASS}
                      disabled={readOnly}
                      value={issue.priority}
                      onChange={(event) =>
                        void update(issue, "priority", event.target.value)
                      }
                    >
                      {Object.entries(PRIORITY_LABELS).map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </span>
                </td>
                <td className="px-2">
                  <select
                    aria-label={`Assignee of ${key}`}
                    className={SELECT_CLASS}
                    disabled={readOnly}
                    value={issue.assigneeId ?? ""}
                    onChange={(event) => {
                      const id = event.target.value || null;

                      void update(issue, "assigneeId", id, {
                        assigneeName:
                          members.find((member) => member.id === id)?.label ??
                          null,
                      });
                    }}
                  >
                    <option value="">Unassigned</option>
                    {members.map((member) => (
                      <option key={member.id} value={member.id}>
                        {member.label}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="px-3 text-muted">
                  {issue.labels.map((label) => label.name).join(", ")}
                </td>
                <td className="whitespace-nowrap px-3 text-muted">
                  {issue.projectName ?? ""}
                </td>
                <td className="whitespace-nowrap px-3 text-muted">
                  {issue.cycleName ?? ""}
                </td>
                <td className="px-3 font-mono text-[11px] text-muted">
                  {issue.estimate && issue.estimate !== "NONE"
                    ? issue.estimate
                    : ""}
                </td>
                <td className="px-2">
                  <input
                    aria-label={`Due date of ${key}`}
                    className={`${SELECT_CLASS} tabular-nums`}
                    disabled={readOnly}
                    type="date"
                    value={issue.dueDate ? issue.dueDate.slice(0, 10) : ""}
                    onChange={(event) =>
                      void update(issue, "dueDate", event.target.value || null)
                    }
                  />
                </td>
                <td className="whitespace-nowrap px-3 tabular-nums text-muted">
                  {day(issue.createdAt)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
