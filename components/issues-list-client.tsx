"use client";

import type { IssueStatus, Priority } from "@/lib/generated/prisma/client";

import {
  CalendarIcon,
  CheckCircleIcon,
  FolderIcon,
  PlusIcon,
} from "@heroicons/react/24/outline";
import { Button, Checkbox, toast } from "@heroui/react";
import clsx from "clsx";
import NextLink from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { IssuePeek } from "@/components/app/issue-peek";
import {
  QuickPicker,
  type QuickPickerOption,
} from "@/components/app/quick-picker";
import { ConfirmDelete } from "@/components/confirm-delete";
import { useT } from "@/components/locale-provider";
import { PriorityIcon, StatusChip } from "@/components/status-chip";
import { SelectField } from "@/components/ui/select-field";
import { bulkIssuesAction } from "@/lib/actions/issues";
import { ESTIMATE_LABELS } from "@/lib/labels";
import {
  type GroupBy,
  type ListProperty,
  orderForDisplay,
  type SortBy,
} from "@/lib/list-display";
import { isOfflineEnabled } from "@/lib/offline/feature";
import { LoadingBlock } from "@/components/ui/states";
import {
  forgetIssues,
  hydrateIssuesFromServer,
  listLocalIssues,
  pullDelta,
  subscribeIssues,
  upsertTeam,
  type ServerIssue,
} from "@/lib/offline/issue-repository";
import { chord } from "@/lib/shortcuts/registry";
import { slaBreached, type SlaWindow } from "@/lib/sla";
import { formatIssueKey } from "@/lib/team-key";
import { useTeamKey } from "@/components/team-key-provider";

type ListLabel = { id: string; name: string; color: string | null };

type ListIssue = {
  id: string;
  number: number | null;
  title: string;
  description?: string;
  status: IssueStatus;
  priority: Priority;
  workflowStatusId?: string | null;
  projectId?: string | null;
  projectName?: string | null;
  dueDate?: string | null;
  estimate?: string | null;
  assignee?: {
    name: string | null;
    email: string;
    image?: string | null;
  } | null;
  cycle?: { name: string } | null;
  createdAt?: string;
  syncStatus?: string;
  labelIds?: string[];
  labels?: ListLabel[];
};

function isTypingTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;

  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    target.isContentEditable
  );
}

function uniqueIssues(rows: ListIssue[]) {
  const seenIds = new Set<string>();
  const seenNumbers = new Set<number>();

  return rows.filter((row) => {
    if (seenIds.has(row.id)) return false;
    if (row.number != null && seenNumbers.has(row.number)) return false;
    seenIds.add(row.id);
    if (row.number != null) seenNumbers.add(row.number);

    return true;
  });
}

function formatDueShort(
  dueDate: string | null | undefined,
  settled: boolean,
): { label: string; tone: "danger" | "warning" | "muted" } | null {
  if (!dueDate) return null;
  const d = new Date(dueDate);

  if (Number.isNaN(d.getTime())) return null;
  const label = d.toLocaleDateString("en", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });

  if (settled) return { label, tone: "muted" };
  const now = new Date();
  const todayUtc = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
  );
  const dueUtc = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  const diffDays = Math.round((dueUtc - todayUtc) / 86_400_000);

  if (diffDays < 0) return { label, tone: "danger" };
  if (diffDays <= 2) return { label, tone: "warning" };

  return { label, tone: "muted" };
}

function initialsFor(name: string | null | undefined, email: string) {
  const src = (name ?? email).trim();
  const parts = src.split(/\s+/);

  if (parts.length >= 2) {
    return `${parts[0]![0] ?? ""}${parts[1]![0] ?? ""}`.toUpperCase();
  }

  return src.slice(0, 2).toUpperCase();
}

const BULK_STATUSES = [
  ["BACKLOG", "Backlog"],
  ["TODO", "Todo"],
  ["IN_PROGRESS", "In progress"],
  ["DONE", "Done"],
  ["CANCELLED", "Canceled"],
] as const;
const BULK_PRIORITIES = [
  ["URGENT", "Urgent"],
  ["HIGH", "High"],
  ["MEDIUM", "Medium"],
  ["LOW", "Low"],
  ["NONE", "No priority"],
] as const;

export function IssuesListClient({
  teamId,
  teamSlug,
  teamName,
  initialIssues,
  filters,
  initialCursor,
  slaHours,
  slaWindow,
  workflows = [],
  archived = false,
  readOnly = false,
  members = [],
  canBulkDelete = false,
  cycles = [],
  projects = [],
  labelOptions = [],
  estimates = [],
  groupBy = "none",
  subGroupBy = "none",
  hiddenProps = [],
  sortBy = "manual",
  projectNames = {},
  keepServerList = false,
}: {
  groupBy?: GroupBy;
  subGroupBy?: GroupBy;
  hiddenProps?: ListProperty[];
  sortBy?: SortBy;
  projectNames?: Record<string, string>;
  keepServerList?: boolean;
  archived?: boolean;
  readOnly?: boolean;
  members?: { id: string; name: string | null; email: string }[];
  canBulkDelete?: boolean;
  /** Bulk-edit targets. Each control only renders when the list is given it. */
  cycles?: { id: string; name: string }[];
  projects?: { id: string; name: string }[];
  /** Labels the bulk bar can add to or take off the selected issues. */
  labelOptions?: { id: string; name: string }[];
  estimates?: { id: string; label: string }[];
  teamId: string;
  teamSlug: string;
  teamName: string;
  initialIssues: ListIssue[];
  initialCursor?: string;
  slaHours?: unknown;
  slaWindow?: SlaWindow;
  workflows?: { id: string; name: string; key?: string }[];
  filters?: {
    status?: string | string[];
    priority?: string;
    cycleId?: string;
    search?: string;
    labelIds?: string[];
  };
}) {
  const router = useRouter();
  const teamKey = useTeamKey(teamSlug);
  const [rawIssues, setIssues] = useState(() => uniqueIssues(initialIssues));
  const serverMetaRef = useRef<Map<string, ListIssue>>(new Map());

  useEffect(() => {
    const map = new Map<string, ListIssue>();

    for (const item of initialIssues) {
      map.set(item.id, item);
    }
    serverMetaRef.current = map;
  }, [initialIssues]);

  const { rows: issues, groups } = useMemo(
    () => orderForDisplay(rawIssues, groupBy, sortBy, projectNames, subGroupBy),
    [rawIssues, groupBy, subGroupBy, sortBy, projectNames],
  );
  const groupAt = useMemo(() => {
    const map = new Map<number, typeof groups>();

    for (const group of groups) {
      map.set(group.start, [...(map.get(group.start) ?? []), group]);
    }

    return map;
  }, [groups]);

  const hidden = useMemo(() => new Set<string>(hiddenProps), [hiddenProps]);

  // Windowing: a long list without group headers renders only the rows near the viewport,
  // between two spacers that keep the scroll height right. Rows are a fixed height, and the
  // focused row always stays mounted so J/K and Enter keep working.
  const WINDOW_AFTER = 150;
  const scrollRef = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState({ top: 0, height: 800, rowH: 36 });

  useEffect(() => {
    const el = scrollRef.current;

    if (!el) return;
    let frame = 0;
    const measure = () => {
      const row = el.querySelector<HTMLElement>(".group.flex");

      setViewport({
        top: el.scrollTop,
        height: el.clientHeight || 800,
        rowH: row?.getBoundingClientRect().height || 36,
      });
    };
    const onScroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };

    measure();
    el.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);

    return () => {
      cancelAnimationFrame(frame);
      el.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, []);

  const windowed = groups.length === 0 && issues.length > WINDOW_AFTER;
  const firstVisible = Math.floor(viewport.top / viewport.rowH);
  const rowsVisible = Math.ceil(viewport.height / viewport.rowH);
  let windowFrom = windowed ? Math.max(0, firstVisible - 20) : 0;
  let windowTo = windowed
    ? Math.min(issues.length, firstVisible + rowsVisible + 20)
    : issues.length;

  const { t } = useT();

  function groupTitle(key: string, by: GroupBy = groupBy): string {
    if (key === "") {
      return by === "assignee"
        ? t("group.unassigned")
        : by === "project"
          ? t("group.noProject")
          : t("group.noCycle");
    }
    if (by === "status") return t(`status.${key as IssueStatus}`);
    if (by === "priority") return t(`priority.${key as Priority}`);
    if (by === "project") return projectNames[key] ?? key;

    return key;
  }
  const [cursor, setCursor] = useState(initialCursor);
  const [loadingMore, setLoadingMore] = useState(false);
  // The focused row is tracked by issue id, not by position: the list re-orders under
  // the cursor (a bulk status change moves the row, a live update inserts one), and "J/K
  // follow what is on screen" has to mean the cursor stays on the same issue.
  const [focusId, setFocusId] = useState<string | null>(null);
  const focusIndex = focusId
    ? issues.findIndex((issue) => issue.id === focusId)
    : -1;

  // The focused row stays mounted even when scrolled far away, so keyboard focus is never lost.
  const focusAt = focusIndex;

  if (windowed && focusAt >= 0) {
    if (focusAt < windowFrom) windowFrom = Math.max(0, focusAt - 2);
    if (focusAt >= windowTo) windowTo = Math.min(issues.length, focusAt + 3);
  }

  const setFocusIndex = useCallback(
    (next: number | ((i: number) => number)) => {
      const base = typeof next === "function" ? next(focusIndex) : next;

      setFocusId(base >= 0 && base < issues.length ? issues[base]!.id : null);
    },
    [focusIndex, issues],
  );
  const [peekOpen, setPeekOpen] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [lastClicked, setLastClicked] = useState<number | null>(null);
  const shiftRef = useRef(false);
  const [bulkPending, setBulkPending] = useState(false);
  const [bulkMessage, setBulkMessage] = useState<string | null>(null);
  // The last archive or restore, kept briefly so it can be undone.
  const [undoable, setUndoable] = useState<{
    action: "archive" | "restore";
    ids: string[];
    rows: (typeof issues)[number][];
  } | null>(null);
  const undoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Rows removed optimistically and still awaiting the server. The offline
  // cache broadcasts on every change and still holds such a row, so without
  // this it would put the row straight back while the request is in flight.
  const pendingRemovalRef = useRef<Set<string>>(new Set());
  const bulkInFlightRef = useRef(false);

  useEffect(
    () => () => {
      if (undoTimer.current) clearTimeout(undoTimer.current);
    },
    [],
  );
  const [picker, setPicker] = useState<
    "status" | "priority" | "assignee" | null
  >(null);

  useEffect(() => {
    // A refreshed page brings the server's list. Adopt it unless an optimistic
    // change is still in flight; that change refreshes the page when it lands.
    if (bulkInFlightRef.current) return;

    // The server's list is now the truth, so nothing is waiting to disappear.
    pendingRemovalRef.current.clear();
    setIssues(uniqueIssues(initialIssues));
    // A refresh must not throw away what the person was doing: every edit and every
    // live update comes through here. The cursor follows its issue (focus is tracked
    // by id), and the selection keeps the rows that are still on screen — archived or
    // deleted rows drop out on their own.
    setSelected((prev) => {
      const visible = new Set(initialIssues.map((issue) => issue.id));
      const kept = [...prev].filter((id) => visible.has(id));

      return kept.length === prev.size ? prev : new Set(kept);
    });
    // The shift-range anchor is a position, so it cannot survive a re-order.
    setLastClicked(null);
  }, [initialIssues]);

  function toggleSelect(index: number, shift: boolean) {
    const row = issues[index];

    if (!row) return;
    setSelected((prev) => {
      const next = new Set(prev);

      if (shift && lastClicked != null) {
        const [from, to] = [lastClicked, index].sort((a, b) => a - b) as [
          number,
          number,
        ];
        const turnOn = !prev.has(row.id);

        for (let i = from; i <= to; i += 1) {
          const id = issues[i]?.id;

          if (!id) continue;
          if (turnOn) next.add(id);
          else next.delete(id);
        }
      } else if (next.has(row.id)) {
        next.delete(row.id);
      } else {
        next.add(row.id);
      }

      return next;
    });
    setLastClicked(index);
  }

  async function runBulk(
    action: "update" | "archive" | "restore" | "delete",
    patch?: Record<string, unknown>,
    idsOverride?: string[],
  ) {
    const ids = idsOverride ?? [...selected];

    if (!ids.length || bulkPending) return;
    // Destructive actions are confirmed by the ConfirmDelete control before
    // they reach here; no native confirm dialog.
    setBulkPending(true);
    setBulkMessage(null);
    bulkInFlightRef.current = true;

    // Archive, restore and delete take their rows out of the list right away;
    // the server confirms below, and anything it refused comes straight back.
    const leaving =
      action === "update" ? [] : issues.filter((row) => ids.includes(row.id));

    for (const row of leaving) pendingRemovalRef.current.add(row.id);

    if (leaving.length) {
      setIssues((curr) => curr.filter((row) => !ids.includes(row.id)));
    }

    const result = await bulkIssuesAction(teamSlug, { ids, action, patch });

    setBulkPending(false);
    bulkInFlightRef.current = false;
    if ("error" in result && result.error) {
      for (const row of leaving) pendingRemovalRef.current.delete(row.id);
      if (leaving.length) setIssues((curr) => [...curr, ...leaving]);
      setBulkMessage(result.error);

      return;
    }
    const ok = new Set<string>("ok" in result ? (result.ok ?? []) : []);
    const failed: { id: string; error: string }[] =
      "failed" in result ? (result.failed ?? []) : [];

    const refused = leaving.filter((row) => !ok.has(row.id));

    for (const row of refused) pendingRemovalRef.current.delete(row.id);
    if (refused.length) setIssues((curr) => [...curr, ...refused]);

    const verb =
      action === "archive"
        ? "archived"
        : action === "restore"
          ? "restored"
          : action === "delete"
            ? "deleted"
            : "updated";
    const summary = `${ok.size} issue${ok.size === 1 ? "" : "s"} ${verb}`;
    // True when the rows that just left were the whole view.
    const emptiedView = leaving.length > 0 && issues.length === leaving.length;

    // The server has deleted these; drop them from the offline cache too, or
    // they keep rendering as ghost rows on this device.
    if (action === "delete" && ok.size) {
      void forgetIssues(teamId, [...ok]);
    }

    if (action === "update") {
      setIssues((curr) =>
        curr.map((row) =>
          ok.has(row.id)
            ? {
                ...row,
                ...(typeof patch?.status === "string"
                  ? { status: patch.status as IssueStatus }
                  : {}),
                ...(typeof patch?.priority === "string"
                  ? { priority: patch.priority as Priority }
                  : {}),
                ...(typeof patch?.workflowStatusId === "string"
                  ? { workflowStatusId: patch.workflowStatusId }
                  : {}),
              }
            : row,
        ),
      );
    } else {
      // Archive, restore and delete leave the current list at once; the server
      // catches up on the refresh below.
      setIssues((curr) => curr.filter((row) => !ok.has(row.id)));

      // When this emptied the view, the page is about to swap in its own empty
      // state and take the result bar with it. Confirm by toast instead: it
      // outlives the list, and it can carry the way back.
      if (emptiedView && ok.size && !failed.length) {
        if (undoTimer.current) clearTimeout(undoTimer.current);
        setUndoable(null);

        const undone = leaving.filter((row) => ok.has(row.id));
        const reversible = action === "archive" || action === "restore";

        toast.success(summary, {
          timeout: reversible ? 10000 : 4000,
          ...(reversible
            ? {
                actionProps: {
                  children: "Undo",
                  size: "sm",
                  variant: "ghost",
                  onPress: () => {
                    // The rows go back at once; the reverse request confirms it.
                    setIssues((curr) => [
                      ...undone,
                      ...curr.filter((row) => !ids.includes(row.id)),
                    ]);
                    void runBulk(
                      action === "archive" ? "restore" : "archive",
                      undefined,
                      ids,
                    );
                  },
                },
              }
            : {}),
        });
      } else if (ok.size && (action === "archive" || action === "restore")) {
        // Archiving is reversible for a few seconds, so offer the way back.
        setUndoable({
          action,
          ids: [...ok],
          rows: leaving.filter((row) => ok.has(row.id)),
        });
        if (undoTimer.current) clearTimeout(undoTimer.current);
        undoTimer.current = setTimeout(() => setUndoable(null), 10000);
      } else {
        setUndoable(null);
      }
    }
    setSelected(new Set(failed.map((f) => f.id)));

    setBulkMessage(
      failed.length
        ? `${ok.size} done, ${failed.length} failed: ${failed[0]!.error}`
        : summary,
    );
    router.refresh();
  }

  useEffect(() => {
    if (archived || keepServerList || !isOfflineEnabled()) return;

    void upsertTeam({ id: teamId, slug: teamSlug, name: teamName });
    let cancelled = false;
    const refresh = () => {
      void listLocalIssues(teamId, filters).then((rows) => {
        setIssues(
          uniqueIssues(
            rows
              .filter((row) => !pendingRemovalRef.current.has(row.id))
              .map((r) => {
                const meta = serverMetaRef.current.get(r.id);

                return {
                  id: r.id,
                  number: r.number,
                  title: r.title,
                  description: r.description,
                  status: r.status as IssueStatus,
                  priority: r.priority as Priority,
                  workflowStatusId: meta?.workflowStatusId,
                  projectId: r.projectId ?? meta?.projectId,
                  projectName:
                    (r.projectId ? projectNames[r.projectId] : null) ??
                    meta?.projectName ??
                    null,
                  dueDate: r.dueDate ?? meta?.dueDate ?? null,
                  estimate: r.estimate ?? meta?.estimate ?? null,
                  assignee: r.assignee ?? meta?.assignee ?? null,
                  cycle: meta?.cycle ?? (r.cycleId ? { name: "" } : null),
                  labels: meta?.labels,
                  labelIds: r.labelIds ?? meta?.labelIds,
                  createdAt: r.createdAt ?? meta?.createdAt,
                  syncStatus: r.syncStatus,
                };
              }),
          ),
        );
      });
    };

    const unsub = subscribeIssues(refresh);

    void (async () => {
      await hydrateIssuesFromServer(
        teamId,
        initialIssues.map(
          (issue) =>
            ({
              id: issue.id,
              number: issue.number ?? 0,
              title: issue.title,
              status: issue.status,
              priority: issue.priority,
              estimate: issue.estimate ?? "NONE",
              dueDate: issue.dueDate ?? null,
              projectId: issue.projectId ?? null,
              order: 0,
              teamId,
              labels: (issue.labelIds ?? []).map((id) => ({ labelId: id })),
              assignee: issue.assignee
                ? {
                    id: "",
                    name: issue.assignee.name,
                    email: issue.assignee.email,
                    image: issue.assignee.image ?? null,
                  }
                : null,
            }) as ServerIssue,
        ),
      );
      if (!cancelled) refresh();
    })();
    void pullDelta(teamId);

    return () => {
      cancelled = true;
      unsub();
    };
  }, [
    teamId,
    teamSlug,
    teamName,
    initialIssues,
    filters,
    archived,
    keepServerList,
    projectNames,
  ]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (isTypingTarget(e.target)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (chord.goArmed || e.defaultPrevented) return;
      if (!issues.length) return;

      if (e.key === "j" || e.key === "J") {
        e.preventDefault();
        setFocusIndex((i) => (i < 0 ? 0 : Math.min(issues.length - 1, i + 1)));
        setPeekOpen(false);
      } else if (e.key === "k" || e.key === "K") {
        e.preventDefault();
        setFocusIndex((i) => (i < 0 ? issues.length - 1 : Math.max(0, i - 1)));
        setPeekOpen(false);
      } else if (e.key === " " || e.code === "Space") {
        e.preventDefault();
        const idx = Math.max(0, focusIndex);

        if (focusIndex < 0) setFocusIndex(idx);
        setPeekOpen((open) => !open);
      } else if (e.key === "Enter") {
        if (focusIndex < 0) return;
        e.preventDefault();
        const issue = issues[focusIndex];

        if (!issue) return;
        const href =
          issue.number != null
            ? `/t/${teamSlug}/issues/${issue.number}`
            : `/t/${teamSlug}/issues/tmp/${issue.id}`;

        router.push(href);
      } else if (e.key === "x" || e.key === "X") {
        if (readOnly) return;
        e.preventDefault();
        const idx = Math.max(0, focusIndex);

        if (focusIndex < 0) setFocusIndex(idx);
        toggleSelect(idx, false);
      } else if (
        !readOnly &&
        !archived &&
        (e.key === "s" || e.key === "p" || e.key === "a")
      ) {
        e.preventDefault();
        if (focusIndex < 0) setFocusIndex(0);
        setPicker(
          e.key === "s" ? "status" : e.key === "p" ? "priority" : "assignee",
        );
      } else if (e.key === "Escape") {
        setPeekOpen(false);
        setSelected(new Set());
        setFocusIndex(-1);
      }
    }

    window.addEventListener("keydown", onKey);

    return () => window.removeEventListener("keydown", onKey);
  }, [issues, focusIndex, teamSlug, router, readOnly, lastClicked, archived]);

  // No rows left. While a bulk change is still in flight, say so; once the
  // page's refresh lands, the page's own empty state takes over.
  if (issues.length === 0) {
    return bulkPending ? (
      <LoadingBlock className="p-4" label="Updating" />
    ) : null;
  }

  function targetIds(): string[] {
    if (selected.size) return [...selected];
    const row = issues[Math.min(Math.max(0, focusIndex), issues.length - 1)];

    return row && row.number != null ? [row.id] : [];
  }

  function pickerOptions(): { title: string; options: QuickPickerOption[] } {
    if (picker === "status") {
      return {
        title: "Set status…",
        options: workflows.length
          ? workflows.map((w) => ({ value: w.id, label: w.name }))
          : BULK_STATUSES.map(([value, label]) => ({ value, label })),
      };
    }
    if (picker === "priority") {
      return {
        title: "Set priority…",
        options: BULK_PRIORITIES.map(([value, label]) => ({ value, label })),
      };
    }

    return {
      title: "Assign to…",
      options: [
        { value: "", label: "Unassigned" },
        ...members.map((m) => ({
          value: m.id,
          label: m.name ?? m.email,
          hint: m.name ? m.email : undefined,
        })),
      ],
    };
  }

  function onPick(value: string) {
    const ids = targetIds();
    const kind = picker;

    setPicker(null);
    if (!ids.length || !kind) return;
    if (kind === "status") {
      void runBulk(
        "update",
        workflows.length ? { workflowStatusId: value } : { status: value },
        ids,
      );
    } else if (kind === "priority") {
      void runBulk("update", { priority: value }, ids);
    } else {
      void runBulk("update", { assigneeId: value || null }, ids);
    }
  }

  const focused =
    focusIndex >= 0
      ? (issues[Math.min(focusIndex, issues.length - 1)] ?? null)
      : null;
  const allSelected = selected.size === issues.length && issues.length > 0;
  const pickerConfig = picker ? pickerOptions() : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {pickerConfig ? (
        <QuickPicker
          options={pickerConfig.options}
          title={pickerConfig.title}
          onClose={() => setPicker(null)}
          onPick={onPick}
        />
      ) : null}

      {selected.size > 0 && !readOnly ? (
        <div
          aria-label="Bulk actions"
          className="z-10 flex shrink-0 flex-wrap items-center gap-2 border-b border-separator bg-surface px-4 py-2 text-[12px]"
          role="toolbar"
        >
          <span className="font-semibold tabular-nums text-foreground">
            {selected.size} selected
          </span>
          <Button
            className="h-7 px-2 text-[12px] text-muted hover:text-foreground"
            size="sm"
            variant="ghost"
            onPress={() => {
              setSelected(
                allSelected ? new Set() : new Set(issues.map((row) => row.id)),
              );
            }}
          >
            {allSelected ? "Clear" : "Select all"}
          </Button>
          {!archived ? (
            <>
              <SelectField
                hideLabel
                aria-label="Set status"
                className="w-28"
                fullWidth={false}
                isDisabled={bulkPending}
                label="Status"
                name="bulk-status"
                options={BULK_STATUSES.map(([id, label]) => ({ id, label }))}
                placeholder="Status…"
                size="sm"
                value={null}
                onChange={(key) => {
                  if (key != null)
                    void runBulk("update", { status: String(key) });
                }}
              />
              <SelectField
                hideLabel
                aria-label="Set priority"
                className="w-28"
                fullWidth={false}
                isDisabled={bulkPending}
                label="Priority"
                name="bulk-priority"
                options={BULK_PRIORITIES.map(([id, label]) => ({ id, label }))}
                placeholder="Priority…"
                size="sm"
                value={null}
                onChange={(key) => {
                  if (key != null)
                    void runBulk("update", { priority: String(key) });
                }}
              />
              {members.length ? (
                <SelectField
                  hideLabel
                  aria-label="Set assignee"
                  className="w-32"
                  fullWidth={false}
                  isDisabled={bulkPending}
                  label="Assignee"
                  name="bulk-assignee"
                  options={[
                    { id: "__none", label: "Unassigned" },
                    ...members.map((member) => ({
                      id: member.id,
                      label: member.name ?? member.email,
                    })),
                  ]}
                  placeholder="Assignee…"
                  size="sm"
                  value={null}
                  onChange={(key) => {
                    if (key == null || key === "") return;
                    void runBulk("update", {
                      assigneeId: key === "__none" ? null : String(key),
                    });
                  }}
                />
              ) : null}
              {cycles.length ? (
                <SelectField
                  hideLabel
                  aria-label="Set cycle"
                  className="w-36"
                  fullWidth={false}
                  isDisabled={bulkPending}
                  label="Cycle"
                  name="bulk-cycle"
                  options={[
                    { id: "__none", label: "No cycle" },
                    ...cycles.map((cycle) => ({
                      id: cycle.id,
                      label: cycle.name,
                    })),
                  ]}
                  placeholder="Cycle…"
                  size="sm"
                  value={null}
                  onChange={(key) => {
                    if (key == null || key === "") return;
                    void runBulk("update", {
                      cycleId: key === "__none" ? null : String(key),
                    });
                  }}
                />
              ) : null}
              {projects.length ? (
                <SelectField
                  hideLabel
                  aria-label="Set project"
                  className="w-36"
                  fullWidth={false}
                  isDisabled={bulkPending}
                  label="Project"
                  name="bulk-project"
                  options={[
                    { id: "__none", label: "No project" },
                    ...projects.map((project) => ({
                      id: project.id,
                      label: project.name,
                    })),
                  ]}
                  placeholder="Project…"
                  size="sm"
                  value={null}
                  onChange={(key) => {
                    if (key == null || key === "") return;
                    void runBulk("update", {
                      projectId: key === "__none" ? null : String(key),
                    });
                  }}
                />
              ) : null}
              {estimates.length ? (
                <SelectField
                  hideLabel
                  aria-label="Set estimate"
                  className="w-24"
                  fullWidth={false}
                  isDisabled={bulkPending}
                  label="Estimate"
                  name="bulk-estimate"
                  options={estimates}
                  placeholder="Estimate…"
                  size="sm"
                  value={null}
                  onChange={(key) => {
                    if (key == null || key === "") return;
                    void runBulk("update", { estimate: String(key) });
                  }}
                />
              ) : null}
              {labelOptions.length ? (
                <>
                  <SelectField
                    hideLabel
                    aria-label="Add label"
                    className="w-32"
                    fullWidth={false}
                    isDisabled={bulkPending}
                    label="Add label"
                    name="bulk-add-label"
                    options={labelOptions.map((label) => ({
                      id: label.id,
                      label: label.name,
                    }))}
                    placeholder="Add label…"
                    size="sm"
                    value={null}
                    onChange={(key) => {
                      if (key == null || key === "") return;
                      void runBulk("update", { addLabelIds: [String(key)] });
                    }}
                  />
                  <SelectField
                    hideLabel
                    aria-label="Remove label"
                    className="w-36"
                    fullWidth={false}
                    isDisabled={bulkPending}
                    label="Remove label"
                    name="bulk-remove-label"
                    options={labelOptions.map((label) => ({
                      id: label.id,
                      label: label.name,
                    }))}
                    placeholder="Remove label…"
                    size="sm"
                    value={null}
                    onChange={(key) => {
                      if (key == null || key === "") return;
                      void runBulk("update", {
                        removeLabelIds: [String(key)],
                      });
                    }}
                  />
                </>
              ) : null}
              <Button
                className="h-7 px-2 text-[12px]"
                isDisabled={bulkPending}
                size="sm"
                variant="outline"
                onPress={() => void runBulk("archive")}
              >
                Archive
              </Button>
            </>
          ) : (
            <Button
              className="h-7 px-2 text-[12px]"
              isDisabled={bulkPending}
              size="sm"
              variant="outline"
              onPress={() => void runBulk("restore")}
            >
              Restore
            </Button>
          )}
          {canBulkDelete ? (
            <ConfirmDelete
              isDisabled={bulkPending}
              prompt={`Delete ${selected.size} issue${selected.size === 1 ? "" : "s"}? They move to Recently deleted, where they can be restored for 30 days.`}
              triggerClassName="h-7 px-2 text-[12px]"
              variant="danger-soft"
              onConfirm={() => void runBulk("delete")}
            />
          ) : null}
          {bulkPending ? <span className="text-muted">Working…</span> : null}
        </div>
      ) : null}

      {bulkMessage ? (
        <div className="flex shrink-0 items-center gap-3 border-b border-separator px-4 py-1.5 text-[12px] text-muted">
          <span role="status">
            {bulkMessage}
            {undoable ? " · " : ""}
          </span>
          {undoable && !bulkPending ? (
            <Button
              className="h-6 px-2 text-[12px]"
              size="sm"
              variant="ghost"
              onPress={() => {
                const previous = undoable;

                setUndoable(null);
                if (undoTimer.current) clearTimeout(undoTimer.current);
                // Put the rows back at once; the restore request confirms it.
                if (previous.action === "archive") {
                  setIssues((curr) => [
                    ...previous.rows,
                    ...curr.filter((row) => !previous.ids.includes(row.id)),
                  ]);
                }
                void runBulk(
                  previous.action === "archive" ? "restore" : "archive",
                  undefined,
                  previous.ids,
                );
              }}
            >
              Undo
            </Button>
          ) : null}
        </div>
      ) : null}

      {/* Minimal column header bar with Select-all & matching column slots */}
      <div className="hidden h-8 shrink-0 items-center gap-3 border-b border-separator bg-surface/50 px-4 text-[11px] font-medium uppercase tracking-wider text-muted sm:flex">
        {!readOnly ? (
          <div className="flex w-5 shrink-0 items-center justify-center">
            <Checkbox
              aria-label="Select all visible issues"
              isSelected={allSelected}
              onChange={() => {
                setSelected(
                  allSelected
                    ? new Set()
                    : new Set(issues.map((row) => row.id)),
                );
              }}
            >
              <Checkbox.Content>
                <Checkbox.Control>
                  <Checkbox.Indicator />
                </Checkbox.Control>
              </Checkbox.Content>
            </Checkbox>
          </div>
        ) : null}
        <span className="w-5 shrink-0 text-center" title="Priority">
          P
        </span>
        <span className="w-16 shrink-0">ID</span>
        <span className="hidden w-28 shrink-0 md:block">Status</span>
        <span className="min-w-0 flex-1">Issue</span>
        <span className="hidden w-20 shrink-0 text-right xl:block">Due</span>
        <span className="hidden w-24 shrink-0 xl:block">Cycle</span>
        <span className="hidden w-32 shrink-0 lg:block">Assignee</span>
      </div>

      <div
        ref={scrollRef}
        className="verk-scroll-thin min-h-0 flex-1 overflow-y-auto"
      >
        <div className="divide-y divide-separator border-b border-separator">
          {windowFrom > 0 ? (
            <div aria-hidden style={{ height: windowFrom * viewport.rowH }} />
          ) : null}
          {issues.map((issue, index) => {
            if (windowed && (index < windowFrom || index >= windowTo)) {
              return null;
            }

            const href =
              issue.number != null
                ? `/t/${teamSlug}/issues/${issue.number}`
                : `/t/${teamSlug}/issues/tmp/${issue.id}`;
            const focusedRow = index === focusIndex;
            const isSelected = selected.has(issue.id);
            const settled =
              issue.status === "DONE" || issue.status === "CANCELLED";
            const breached =
              issue.createdAt &&
              slaBreached(
                issue.priority,
                issue.status,
                new Date(issue.createdAt),
                slaHours,
                new Date(),
                slaWindow,
              );
            const due = formatDueShort(issue.dueDate, settled);
            const estimateLabel =
              !hidden.has("estimate") &&
              issue.estimate &&
              issue.estimate !== "NONE"
                ? (ESTIMATE_LABELS[
                    issue.estimate as keyof typeof ESTIMATE_LABELS
                  ] ?? issue.estimate)
                : null;
            const labels = hidden.has("labels") ? [] : (issue.labels ?? []);
            const header = groupAt.get(index);

            return (
              <div key={issue.id} className="contents">
                {header?.map((group) => (
                  <div
                    key={`${group.level}:${group.key}`}
                    className={clsx(
                      "flex items-center justify-between gap-2 border-y border-separator/80 py-1.5 text-[12px] font-semibold text-foreground",
                      group.level === 0
                        ? "bg-surface/75 px-4"
                        : "bg-background pl-8 pr-4 font-medium",
                    )}
                    role="presentation"
                  >
                    <span>{groupTitle(group.key, group.by)}</span>
                    <span className="rounded-full border border-separator bg-background px-2 py-0.5 text-[11px] font-medium tabular-nums text-muted">
                      {group.count}
                    </span>
                  </div>
                ))}
                {/* The row is a roving-focus power-user layer (j/k/x/s/p/a + Enter) that
                    mirrors the real link inside it; screen readers reach the title link
                    and the labelled checkbox directly, so the row stays a plain focusable
                    container (a grid role would forbid those children). */}
                {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions */}
                <div
                  className={clsx(
                    "group flex h-[var(--row-h)] min-h-[var(--row-h)] cursor-default items-center gap-3 border-l-2 px-4 text-[13px] transition-colors",
                    // Rows outside the viewport skip layout and paint: a long list stays cheap
                    // without windowing, so keyboard focus and selection still see every row.
                    "[contain-intrinsic-size:auto_var(--row-h)] [content-visibility:auto]",
                    focusedRow
                      ? "border-l-accent bg-accent/[0.06]"
                      : isSelected
                        ? "border-l-accent/50 bg-accent/[0.03]"
                        : "border-l-transparent hover:bg-default/50",
                  )}
                  data-focused={focusedRow || undefined}
                  data-selected={isSelected || undefined}
                  // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
                  tabIndex={
                    focusedRow || (focusIndex < 0 && index === 0) ? 0 : -1
                  }
                  onClick={(e) => {
                    if (
                      (e.target as HTMLElement).closest("[data-row-checkbox]")
                    )
                      return;
                    setFocusIndex(index);
                  }}
                  onKeyDown={(e) => {
                    if (isTypingTarget(e.target)) return;
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setFocusIndex(index);
                    }
                  }}
                >
                  {!readOnly ? (
                    <span
                      className={clsx(
                        "flex w-5 shrink-0 items-center justify-center transition-opacity",
                        selected.size > 0 || isSelected
                          ? "opacity-100"
                          : "opacity-0 group-hover:opacity-100 focus-within:opacity-100",
                      )}
                      data-row-checkbox=""
                      onKeyDownCapture={(e) => {
                        if (e.key === " ") shiftRef.current = e.shiftKey;
                      }}
                      onPointerDownCapture={(e) => {
                        shiftRef.current = e.shiftKey;
                      }}
                    >
                      <Checkbox
                        aria-label={`Select ${formatIssueKey(teamKey, issue.number)}`}
                        id={`select-issue-${issue.id}`}
                        isSelected={isSelected}
                        onChange={() => toggleSelect(index, shiftRef.current)}
                      >
                        <Checkbox.Content>
                          <Checkbox.Control>
                            <Checkbox.Indicator />
                          </Checkbox.Control>
                        </Checkbox.Content>
                      </Checkbox>
                    </span>
                  ) : null}

                  {/* Priority signal icon */}
                  <div
                    className={clsx(
                      "w-5 shrink-0 items-center justify-center",
                      hidden.has("priority") ? "hidden" : "hidden sm:flex",
                    )}
                  >
                    <PriorityIcon priority={issue.priority} />
                  </div>

                  {/* Mono key */}
                  <NextLink
                    className={clsx(
                      "min-h-6 w-16 shrink-0 items-center truncate font-mono text-[11px] tabular-nums text-muted transition-colors hover:text-accent",
                      hidden.has("id") ? "hidden" : "inline-flex",
                    )}
                    href={href}
                  >
                    {formatIssueKey(teamKey, issue.number)}
                  </NextLink>

                  {/* Status */}
                  <div
                    className={clsx(
                      "w-28 shrink-0",
                      hidden.has("status") ? "hidden" : "hidden md:block",
                    )}
                  >
                    <StatusChip quiet status={issue.status} />
                  </div>

                  {/* Title + right-aligned labels / project */}
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <div className="flex min-w-0 flex-1 items-center gap-2">
                      {issue.status === "DONE" ? (
                        <CheckCircleIcon
                          aria-hidden
                          className="size-3.5 shrink-0 text-success md:hidden"
                        />
                      ) : null}
                      <NextLink
                        className={clsx(
                          "inline-flex min-h-6 min-w-0 items-center truncate font-medium transition-colors hover:text-accent",
                          settled ? "text-muted" : "text-foreground",
                        )}
                        href={href}
                        title={issue.title}
                      >
                        {issue.title}
                      </NextLink>
                      {issue.syncStatus === "pending" ? (
                        <span className="shrink-0 rounded-full border border-separator bg-surface px-1.5 py-px text-[11px] text-muted">
                          syncing
                        </span>
                      ) : null}
                    </div>

                    {labels.length > 0 ||
                    (issue.projectName &&
                      groupBy !== "project" &&
                      !hidden.has("project")) ||
                    breached ||
                    estimateLabel ? (
                      <div className="hidden shrink-0 items-center gap-1.5 lg:flex">
                        {labels.slice(0, 2).map((label) => {
                          const color = label.color ?? "var(--muted)";

                          return (
                            <span
                              key={label.id}
                              className="inline-flex max-w-[7rem] items-center gap-1 rounded-full border px-1.5 py-px text-[11px] font-medium leading-4 text-foreground/85"
                              style={{
                                backgroundColor: `color-mix(in oklch, ${color} 12%, transparent)`,
                                borderColor: `color-mix(in oklch, ${color} 30%, var(--separator))`,
                              }}
                            >
                              <span
                                aria-hidden
                                className="size-1.5 shrink-0 rounded-full"
                                style={{ background: color }}
                              />
                              <span className="truncate">{label.name}</span>
                            </span>
                          );
                        })}
                        {labels.length > 2 ? (
                          <span className="rounded-full bg-default px-1.5 py-px text-[11px] font-medium text-muted">
                            +{labels.length - 2}
                          </span>
                        ) : null}
                        {issue.projectName &&
                        groupBy !== "project" &&
                        !hidden.has("project") ? (
                          <span className="inline-flex max-w-[8.5rem] items-center gap-1 rounded-md border border-separator/70 bg-surface px-1.5 py-px text-[11px] text-muted">
                            <FolderIcon className="size-3 shrink-0" />
                            <span
                              className="truncate"
                              title={issue.projectName}
                            >
                              {issue.projectName}
                            </span>
                          </span>
                        ) : null}
                        {breached ? (
                          <span className="shrink-0 rounded border border-danger/30 bg-danger-soft px-1.5 py-px text-[11px] font-semibold uppercase tracking-wide text-danger-soft-foreground">
                            SLA
                          </span>
                        ) : null}
                        {estimateLabel ? (
                          <span
                            className="hidden shrink-0 rounded border border-separator bg-surface px-1.5 py-px font-mono text-[11px] font-medium text-muted xl:inline-flex"
                            title="Estimate"
                          >
                            {estimateLabel}
                          </span>
                        ) : null}
                      </div>
                    ) : null}
                  </div>

                  {/* Due date */}
                  <span
                    className={clsx(
                      "w-20 shrink-0 justify-end",
                      hidden.has("due") ? "hidden" : "hidden xl:flex",
                    )}
                  >
                    {due ? (
                      <span
                        className={clsx(
                          "inline-flex items-center gap-1 rounded px-1.5 py-px text-[11px] font-medium tabular-nums",
                          due.tone === "danger"
                            ? "bg-danger-soft text-danger-soft-foreground"
                            : due.tone === "warning"
                              ? "bg-warning-soft text-warning-soft-foreground"
                              : "text-muted",
                        )}
                      >
                        <CalendarIcon className="size-3 shrink-0" />
                        {due.label}
                      </span>
                    ) : (
                      <span className="text-[11px] text-muted">—</span>
                    )}
                  </span>

                  {/* Cycle */}
                  <span
                    className={clsx(
                      "w-24 shrink-0 truncate text-[12px] text-muted",
                      hidden.has("cycle") ? "hidden" : "hidden xl:block",
                    )}
                  >
                    {issue.cycle?.name ? (
                      <span className="inline-flex items-center rounded-md border border-separator/70 bg-surface px-1.5 py-0.5 text-[11px] font-medium text-foreground/80">
                        {issue.cycle.name}
                      </span>
                    ) : (
                      <span className="text-[11px] text-muted">—</span>
                    )}
                  </span>

                  {/* Assignee */}
                  <div
                    className={clsx(
                      "w-32 shrink-0 items-center gap-1.5",
                      hidden.has("assignee") ? "hidden" : "hidden lg:flex",
                    )}
                  >
                    {issue.assignee ? (
                      <>
                        <span
                          aria-hidden
                          className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-accent-soft text-[9.5px] font-semibold text-accent-soft-foreground ring-1 ring-accent/25"
                        >
                          {initialsFor(
                            issue.assignee.name,
                            issue.assignee.email,
                          )}
                        </span>
                        <span
                          className="truncate text-[12px] text-foreground/85"
                          title={issue.assignee.name ?? issue.assignee.email}
                        >
                          {issue.assignee.name ?? issue.assignee.email}
                        </span>
                      </>
                    ) : (
                      <span className="text-[11px] text-muted">—</span>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
          {windowed && windowTo < issues.length ? (
            <div
              aria-hidden
              style={{ height: (issues.length - windowTo) * viewport.rowH }}
            />
          ) : null}
        </div>

        {/* Footer quick-add & Load more */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
          {!readOnly && !archived ? (
            <Button
              className="h-7 px-2 text-[12px] text-muted hover:text-foreground"
              size="sm"
              variant="ghost"
              onPress={() =>
                window.dispatchEvent(new CustomEvent("verk:create-issue"))
              }
            >
              <PlusIcon className="mr-1 size-3.5" />
              New issue
            </Button>
          ) : (
            <span />
          )}

          {cursor ? (
            <Button
              className="h-7 px-3 text-[12px]"
              isDisabled={loadingMore}
              size="sm"
              variant="outline"
              onPress={() => {
                setLoadingMore(true);
                const params = new URLSearchParams();

                for (const status of [filters?.status ?? []].flat()) {
                  params.append("status", status);
                }
                if (filters?.priority) params.set("priority", filters.priority);
                if (filters?.cycleId) params.set("cycleId", filters.cycleId);
                if (filters?.search) params.set("search", filters.search);
                if (archived) params.set("archived", "true");
                params.set("cursor", cursor);
                params.set("take", "100");
                void fetch(`/api/teams/${teamId}/issues?${params}`, {
                  credentials: "same-origin",
                })
                  .then((res) => res.json())
                  .then((data) => {
                    const next = (data.issues ?? []) as ListIssue[];

                    setIssues((curr) => [...curr, ...next]);
                    setCursor(data.nextCursor);
                  })
                  .finally(() => setLoadingMore(false));
              }}
            >
              {loadingMore ? "Loading…" : "Load more"}
            </Button>
          ) : (
            <span className="text-[11px] tabular-nums text-muted">
              {issues.length} {issues.length === 1 ? "issue" : "issues"}
            </span>
          )}
        </div>
      </div>

      {peekOpen ? (
        <IssuePeek
          issue={focused}
          teamId={teamId}
          teamSlug={teamSlug}
          workflows={workflows}
          onClose={() => setPeekOpen(false)}
        />
      ) : null}
    </div>
  );
}
