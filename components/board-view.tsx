"use client";

import type { IssueStatus, Priority } from "@/lib/generated/prisma/client";
import type { LocalIssue } from "@/lib/offline/db";
import { useIssueView } from "./issue-view-context";
import type { BoardGroupBy, BoardSortBy } from "@/lib/board-columns";
import type { UpdateIssueLocalPatch } from "@/lib/offline/outbox-payload";

import {
  closestCorners,
  DndContext,
  type CollisionDetection,
  DragEndEvent,
  DragOverlay,
  DragStartEvent,
  type KeyboardCoordinateGetter,
  KeyboardSensor,
  PointerSensor,
  pointerWithin,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  ArrowPathIcon,
  CalendarIcon,
  ChatBubbleLeftIcon,
  CheckCircleIcon,
  ChevronLeftIcon,
  ExclamationTriangleIcon,
  FolderIcon,
  PlusIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import { Button, Checkbox } from "@heroui/react";
import clsx from "clsx";
import NextLink from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { IssuePeek } from "@/components/app/issue-peek";
import {
  QuickPicker,
  type QuickPickerOption,
} from "@/components/app/quick-picker";
import { ConflictModal } from "@/components/pwa/conflict-modal";
import { PriorityIcon, StatusIcon } from "@/components/status-chip";
import { type BoardCardFields, useBoardPrefs } from "@/lib/board-prefs";
import {
  BOARD_COLUMNS,
  ESTIMATE_LABELS,
  PRIORITY_LABELS,
  STATUS_LABELS,
  statusToWorkflowKey,
} from "@/lib/labels";
import { isOfflineEnabled } from "@/lib/offline/feature";
import {
  createIssueLocal,
  getLocalIssue,
  hydrateIssuesFromServer,
  listLocalIssues,
  pullDelta,
  reorderIssueLocal,
  subscribeIssues,
  updateIssueLocal,
  upsertTeam,
  type ServerIssue,
} from "@/lib/offline/issue-repository";
import { chord, isTypingTarget } from "@/lib/shortcuts/registry";
import { slaBreached, type SlaWindow } from "@/lib/sla";
import { formatIssueKey } from "@/lib/team-key";
import { useTeamKey } from "@/components/team-key-provider";

type BoardIssue = {
  id: string;
  number: number | null;
  title: string;
  description?: string;
  status: IssueStatus;
  workflowStatusId?: string | null;
  columnKey?: string;
  priority: Priority;
  estimate?: string | null;
  dueDate?: string | Date | null;
  projectId?: string | null;
  projectName?: string | null;
  subIssueTotal?: number;
  subIssueDone?: number;
  commentCount?: number;
  order: number;
  revision?: number;
  syncStatus?: string;
  createdAt?: string | Date;
  assigneeId?: string | null;
  assignee: {
    id: string;
    name: string | null;
    email: string;
    image: string | null;
  } | null;
  labels?: { id: string; name: string; color: string | null }[];
};

const PRIORITY_RANK: Record<string, number> = {
  URGENT: 0,
  HIGH: 1,
  MEDIUM: 2,
  LOW: 3,
  NONE: 4,
};

function uniqueBoardIssues(rows: BoardIssue[]) {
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

/**
 * `closestCorners` always resolves to SOME droppable, so releasing a drag far outside
 * the board would still move the card into the nearest column. Prefer whatever is
 * directly under the pointer; fall back to the nearest container only within a small
 * margin, and treat anything else as a cancelled drop.
 *
 * A keyboard drag has no pointer: dnd-kit starts it at `{0, 0}` and reports the drag's
 * translate as the pointer coordinates, which lands anywhere in the viewport. What is
 * "under" a keyboard drag is the middle of the dragged card.
 */
function detectBoardCollisions(
  args: Parameters<CollisionDetection>[0],
  isKeyboardDrag: boolean,
) {
  const pointer =
    isKeyboardDrag && args.collisionRect
      ? {
          x: args.collisionRect.left + args.collisionRect.width / 2,
          y: args.collisionRect.top + args.collisionRect.height / 2,
        }
      : args.pointerCoordinates;
  const within = pointerWithin({ ...args, pointerCoordinates: pointer });

  if (within.length) return within;

  if (!pointer) return [];

  const margin = 80;
  const nearby = args.droppableContainers.filter((container) => {
    const rect = container.rect.current;

    if (!rect) return false;

    return (
      pointer.x >= rect.left - margin &&
      pointer.x <= rect.right + margin &&
      pointer.y >= rect.top - margin &&
      pointer.y <= rect.bottom + margin
    );
  });

  if (!nearby.length) return [];

  return closestCorners({ ...args, droppableContainers: nearby });
}

type ColumnRect = { id: string; rect: ClientRect };

/**
 * Where a keyboard drag goes on an arrow key. dnd-kit's stock sortable getter steps by
 * neighbouring-item geometry, which on a board moved the dragged card a few pixels
 * inside its own column — so `M`, arrows, Enter could never reach another column.
 * Here left and right mean the adjacent column at the same height, and up and down the
 * row above or below inside the current column.
 */
function makeBoardKeyboardCoordinates(
  columnIds: readonly string[],
): KeyboardCoordinateGetter {
  return (event, { context, currentCoordinates }) => {
    const { collisionRect, droppableRects } = context;

    if (!collisionRect || !currentCoordinates) return undefined;

    const columns = columnIds
      .map((id) => ({ id, rect: droppableRects.get(id) ?? null }))
      .filter((column): column is ColumnRect => column.rect !== null)
      .sort((a, b) => a.rect.left - b.rect.left);

    if (!columns.length) return undefined;

    const clamp = (value: number, min: number, max: number) =>
      Math.max(min, Math.min(max, value));
    const centerX = currentCoordinates.x + collisionRect.width / 2;
    const currentIndex = Math.max(
      0,
      columns.findIndex(
        (column) => centerX >= column.rect.left && centerX <= column.rect.right,
      ),
    );
    const current = columns[currentIndex]!;

    if (event.code === "ArrowLeft" || event.code === "ArrowRight") {
      const step = event.code === "ArrowRight" ? 1 : -1;
      const target =
        columns[clamp(currentIndex + step, 0, columns.length - 1)]!;

      return {
        x: target.rect.left + target.rect.width / 2 - collisionRect.width / 2,
        y: clamp(
          currentCoordinates.y,
          target.rect.top,
          Math.max(target.rect.top, target.rect.bottom - collisionRect.height),
        ),
      };
    }

    if (event.code === "ArrowUp" || event.code === "ArrowDown") {
      const step = event.code === "ArrowDown" ? 1 : -1;

      return {
        x: currentCoordinates.x,
        y: clamp(
          currentCoordinates.y + step * (collisionRect.height + 8),
          current.rect.top,
          Math.max(
            current.rect.top,
            current.rect.bottom - collisionRect.height,
          ),
        ),
      };
    }

    return undefined;
  };
}

/**
 * Spinner for queued edits. Shown immediately when offline (the edit is parked in the
 * outbox) but delayed online, so a warm ~150ms sync round-trip stays invisible instead
 * of flashing on every drag.
 */
function PendingSyncIcon() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      setVisible(true);

      return;
    }

    const timer = window.setTimeout(() => setVisible(true), 1500);
    const showWhenOffline = () => {
      if (!navigator.onLine) setVisible(true);
    };

    window.addEventListener("offline", showWhenOffline);

    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("offline", showWhenOffline);
    };
  }, []);

  if (!visible) return null;

  return (
    <ArrowPathIcon className="size-3 animate-spin text-muted" title="Syncing" />
  );
}

/**
 * Column for a local-cache row. Freshness order: the drop's own column (it survives
 * the sync ack), then the row's status once it disagrees with the server-rendered
 * snapshot, then the snapshot's column — never the stale snapshot alone.
 */
function localRowColumnKey(
  row: { status: string; columnKey?: string },
  meta: BoardIssue | undefined,
): string {
  if (row.columnKey) return row.columnKey;

  const byStatus = statusToWorkflowKey(row.status as IssueStatus);

  if (!meta) return byStatus;

  const metaByStatus = statusToWorkflowKey(meta.status as IssueStatus);

  return metaByStatus === byStatus ? (meta.columnKey ?? byStatus) : byStatus;
}

function sortColumnIssues(
  rows: BoardIssue[],
  sortBy: BoardSortBy,
): BoardIssue[] {
  const copy = [...rows];

  copy.sort((a, b) => {
    if (sortBy === "priority") {
      const diff =
        (PRIORITY_RANK[a.priority] ?? 9) - (PRIORITY_RANK[b.priority] ?? 9);

      if (diff !== 0) return diff;
    } else if (sortBy === "newest" || sortBy === "oldest") {
      const at = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const bt = b.createdAt ? new Date(b.createdAt).getTime() : 0;

      if (at !== bt) return sortBy === "newest" ? bt - at : at - bt;
    } else if (sortBy === "title") {
      const diff = a.title.localeCompare(b.title, undefined, {
        sensitivity: "base",
      });

      if (diff !== 0) return diff;
    }

    return a.order - b.order;
  });

  return copy;
}

function applyPatchToIssue(
  item: BoardIssue,
  patch: Record<string, unknown>,
  ctx: {
    groupBy: BoardGroupBy;
    workflows: { id: string; name: string; key?: string }[];
    members: { id: string; name: string | null; email: string }[];
    columnStatus?: Record<string, IssueStatus>;
  },
): BoardIssue {
  const next = { ...item };

  if (typeof patch.workflowStatusId === "string") {
    const wf = ctx.workflows.find((w) => w.id === patch.workflowStatusId);

    next.workflowStatusId = patch.workflowStatusId;
    if (wf?.key && ctx.columnStatus?.[wf.key]) {
      next.status = ctx.columnStatus[wf.key]!;
      if (ctx.groupBy === "status") next.columnKey = wf.key;
    }
  }
  if (typeof patch.priority === "string") {
    next.priority = patch.priority as Priority;
    if (ctx.groupBy === "priority") next.columnKey = patch.priority;
  }
  if ("assigneeId" in patch) {
    const aid = typeof patch.assigneeId === "string" ? patch.assigneeId : null;
    const member = aid ? ctx.members.find((m) => m.id === aid) : null;

    next.assigneeId = aid;
    next.assignee = member
      ? {
          id: member.id,
          name: member.name,
          email: member.email,
          image: null,
        }
      : null;
    if (ctx.groupBy === "assignee") next.columnKey = aid ?? "none";
  }

  return next;
}

function formatDueBadge(
  dueDate: string | Date | null | undefined,
  settled: boolean,
): { label: string; tone: "danger" | "warning" | "neutral" } | null {
  if (!dueDate) return null;
  const date = new Date(dueDate);

  if (Number.isNaN(date.getTime())) return null;
  const now = new Date();
  const diffDays = Math.ceil((date.getTime() - now.getTime()) / 86_400_000);
  const label = date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });

  if (settled) return { label, tone: "neutral" };
  if (diffDays < 0) return { label, tone: "danger" };
  if (diffDays <= 2) return { label, tone: "warning" };

  return { label, tone: "neutral" };
}

function AssigneeAvatar({
  name,
  email,
  image,
  size = "sm",
}: {
  name: string | null;
  email: string;
  image: string | null;
  size?: "xs" | "sm";
}) {
  const label = name ?? email;
  const initials =
    label
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase())
      .join("") || "?";
  const dim = size === "xs" ? "size-4 text-[8px]" : "size-5 text-[9px]";

  if (image) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- avatar URLs come from whichever OAuth provider signed in, which next/image cannot optimize without a host list
      <img
        alt={label}
        className={clsx(
          dim,
          "shrink-0 rounded-full object-cover ring-1 ring-separator/60",
        )}
        src={image}
        title={label}
      />
    );
  }

  return (
    <span
      className={clsx(
        dim,
        "inline-flex shrink-0 items-center justify-center rounded-full bg-accent-soft font-semibold leading-none text-accent-soft-foreground ring-1 ring-accent/25",
      )}
      title={label}
    >
      {initials}
    </span>
  );
}

/** Shared card presentation used inside both SortableCard and DragOverlay. */
function BoardCardContent({
  issue,
  teamSlug,
  fields,
  groupBy,
  slaHours,
  slaWindow,
  onConflict,
  isSelected,
  hasAnySelected,
  readOnly,
  onToggleSelect,
}: {
  issue: BoardIssue;
  teamSlug: string;
  fields: BoardCardFields;
  groupBy: BoardGroupBy;
  slaHours?: unknown;
  slaWindow?: SlaWindow;
  onConflict?: (id: string) => void;
  isSelected?: boolean;
  hasAnySelected?: boolean;
  readOnly?: boolean;
  onToggleSelect?: () => void;
}) {
  const teamKey = useTeamKey(teamSlug);
  const href =
    issue.number != null
      ? `/t/${teamSlug}/issues/${issue.number}`
      : `/t/${teamSlug}/issues/tmp/${issue.id}`;
  const settled = issue.status === "DONE" || issue.status === "CANCELLED";
  const labels = fields.labels ? (issue.labels ?? []) : [];
  const breached =
    fields.sla &&
    Boolean(issue.createdAt) &&
    slaBreached(
      issue.priority,
      issue.status,
      new Date(issue.createdAt!),
      slaHours,
      new Date(),
      slaWindow,
    );
  const due = fields.dueDate ? formatDueBadge(issue.dueDate, settled) : null;
  const estimateLabel =
    fields.estimate && issue.estimate && issue.estimate !== "NONE"
      ? (ESTIMATE_LABELS[issue.estimate as keyof typeof ESTIMATE_LABELS] ??
        issue.estimate)
      : null;
  const showProject =
    fields.project && groupBy !== "project" && Boolean(issue.projectName);
  const showSubIssues = fields.counts && (issue.subIssueTotal ?? 0) > 0;
  const showComments = fields.counts && (issue.commentCount ?? 0) > 0;
  const hasFooter =
    fields.priority ||
    showProject ||
    Boolean(estimateLabel) ||
    Boolean(due) ||
    showSubIssues ||
    showComments ||
    labels.length > 0;

  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          {!readOnly && onToggleSelect ? (
            <span
              className={clsx(
                "shrink-0 transition-opacity",
                isSelected || hasAnySelected
                  ? "opacity-100"
                  : "w-0 overflow-hidden opacity-0 group-hover/card:w-auto group-hover/card:overflow-visible group-hover/card:opacity-100 focus-within:w-auto focus-within:opacity-100",
              )}
              data-card-interactive=""
              role="presentation"
              onClick={(e) => e.stopPropagation()}
              onPointerDown={(e) => e.stopPropagation()}
            >
              <Checkbox
                aria-label={`Select ${formatIssueKey(teamKey, issue.number)}`}
                id={`select-issue-${issue.id}`}
                isSelected={Boolean(isSelected)}
                onChange={onToggleSelect}
              >
                <Checkbox.Content>
                  <Checkbox.Control>
                    <Checkbox.Indicator />
                  </Checkbox.Control>
                </Checkbox.Content>
              </Checkbox>
            </span>
          ) : null}
          <NextLink
            className="inline-flex min-h-6 items-center truncate font-mono text-[12px] font-normal tracking-wide text-muted transition-colors hover:text-foreground"
            data-card-interactive=""
            href={href}
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
          >
            {formatIssueKey(teamKey, issue.number)}
          </NextLink>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {breached ? (
            <span className="rounded border border-danger/25 bg-danger-soft px-1 py-px text-[11px] font-semibold uppercase tracking-wide text-danger-soft-foreground">
              SLA
            </span>
          ) : null}
          {issue.syncStatus === "pending" ? <PendingSyncIcon /> : null}
          {issue.syncStatus === "conflict" && onConflict ? (
            <span
              data-card-interactive=""
              role="presentation"
              onClick={(e) => e.stopPropagation()}
              onPointerDown={(e) => e.stopPropagation()}
            >
              <Button
                isIconOnly
                aria-label="Resolve sync conflict"
                className="h-5 w-5 min-w-0 text-warning"
                size="sm"
                variant="ghost"
                onPress={() => onConflict(issue.id)}
              >
                <ExclamationTriangleIcon className="size-3.5" />
              </Button>
            </span>
          ) : null}
          {fields.assignee && issue.assignee ? (
            <AssigneeAvatar
              email={issue.assignee.email}
              image={issue.assignee.image}
              name={issue.assignee.name}
            />
          ) : fields.assignee ? (
            <span
              aria-hidden
              className="inline-flex size-5 shrink-0 rounded-full border border-dashed border-separator"
            />
          ) : null}
        </div>
      </div>

      <div className="mt-1.5 flex items-start gap-2">
        <span className="mt-0.5 shrink-0">
          <StatusIcon status={issue.status} />
        </span>
        <p
          className={clsx(
            "line-clamp-2 text-[13px] font-medium leading-[1.35]",
            settled ? "text-muted" : "text-foreground",
          )}
          title={issue.title}
        >
          {issue.title}
        </p>
      </div>

      {hasFooter ? (
        <div className="mt-2.5 flex items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-[11px] text-muted">
            {fields.priority ? (
              <span className="inline-flex h-5 items-center justify-center rounded-md border border-separator bg-background px-1.5">
                <PriorityIcon priority={issue.priority} />
              </span>
            ) : null}
            {showProject ? (
              <span className="inline-flex max-w-[9rem] items-center gap-1 rounded-full border border-separator bg-background px-2 py-px text-muted">
                <FolderIcon className="size-3 shrink-0" />
                <span className="truncate">{issue.projectName}</span>
              </span>
            ) : null}
            {labels.slice(0, 2).map((label) => {
              const color = label.color ?? "var(--muted)";

              return (
                <span
                  key={label.id}
                  className="inline-flex max-w-[7.5rem] items-center gap-1.5 rounded-full border border-separator bg-background px-2 py-px text-[11px] font-medium leading-4 text-muted"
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
              <span
                className="shrink-0 rounded-full border border-separator bg-surface px-1.5 py-px text-[11px] font-medium text-muted"
                title={labels
                  .slice(2)
                  .map((l) => l.name)
                  .join(", ")}
              >
                +{labels.length - 2}
              </span>
            ) : null}
            {estimateLabel ? (
              <span className="rounded-md border border-separator bg-background px-1.5 py-px font-mono text-[11px] font-medium text-muted">
                {estimateLabel}
              </span>
            ) : null}
            {due ? (
              <span
                className={clsx(
                  "inline-flex items-center gap-1 rounded-md px-1.5 py-px font-medium tabular-nums",
                  due.tone === "danger"
                    ? "bg-danger-soft text-danger-soft-foreground"
                    : due.tone === "warning"
                      ? "bg-warning-soft text-warning-soft-foreground"
                      : "bg-surface text-muted",
                )}
              >
                <CalendarIcon className="size-3 shrink-0" />
                <span>{due.label}</span>
              </span>
            ) : null}
            {showSubIssues ? (
              <span
                className="inline-flex items-center gap-1 tabular-nums text-muted"
                title="Sub-issues completed"
              >
                <CheckCircleIcon className="size-3 shrink-0" />
                <span>
                  {issue.subIssueDone ?? 0}/{issue.subIssueTotal}
                </span>
              </span>
            ) : null}
            {showComments ? (
              <span
                className="inline-flex items-center gap-0.5 tabular-nums text-muted"
                title="Comments"
              >
                <ChatBubbleLeftIcon className="size-3 shrink-0" />
                <span>{issue.commentCount}</span>
              </span>
            ) : null}
          </div>
        </div>
      ) : null}
    </>
  );
}

function SortableCard({
  issue,
  teamSlug,
  fields,
  groupBy,
  onConflict,
  slaHours,
  slaWindow,
  isFocused,
  isSelected,
  hasAnySelected,
  readOnly,
  onFocusAndPeek,
  onToggleSelect,
}: {
  issue: BoardIssue;
  teamSlug: string;
  fields: BoardCardFields;
  groupBy: BoardGroupBy;
  onConflict: (id: string) => void;
  slaHours?: unknown;
  slaWindow?: SlaWindow;
  isFocused: boolean;
  isSelected: boolean;
  hasAnySelected: boolean;
  readOnly: boolean;
  onFocusAndPeek: () => void;
  onToggleSelect: () => void;
}) {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: issue.id,
    data: { status: issue.status },
    disabled: readOnly,
  });

  useEffect(() => {
    if (isFocused && cardRef.current) {
      cardRef.current.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }, [isFocused]);

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.35 : 1,
  };

  const { role: _role, tabIndex: _tabIndex, ...dndAttributes } = attributes;
  const settled = issue.status === "DONE" || issue.status === "CANCELLED";

  void _role;
  void _tabIndex;

  return (
    <div
      ref={(node) => {
        setNodeRef(node);
        cardRef.current = node;
      }}
      className={clsx(
        "group/card rounded-lg border bg-overlay p-3 shadow-sm transition-[border-color,box-shadow,background-color]",
        "hover:border-separator hover:shadow-md",
        "data-[draggable=true]:cursor-grab data-[draggable=true]:active:cursor-grabbing",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60",
        isFocused
          ? "border-accent/70 bg-accent/[0.03] shadow-sm"
          : isSelected
            ? "border-accent/55 bg-accent/[0.04] ring-1 ring-accent/45"
            : "border-separator/75",
        settled && !isFocused && !isSelected && "opacity-90",
      )}
      data-board-card={issue.id}
      data-draggable={listeners ? "true" : "false"}
      role="button"
      style={style}
      tabIndex={isFocused ? 0 : -1}
      {...dndAttributes}
      {...listeners}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest("[data-card-interactive]"))
          return;
        onFocusAndPeek();
      }}
      onKeyDown={(e) => {
        if ((e.target as HTMLElement).closest("[data-card-interactive]"))
          return;
        // dnd-kit's KeyboardSensor handles pick-up (M), moves (arrows) and drop
        // (Enter/Space) while a drag is active — it preventDefaults those keys.
        listeners?.onKeyDown?.(e);
        if (e.defaultPrevented) return;
        if (e.key === " ") {
          e.preventDefault();
          e.stopPropagation();
          onFocusAndPeek();
        }
      }}
    >
      <BoardCardContent
        fields={fields}
        groupBy={groupBy}
        hasAnySelected={hasAnySelected}
        isSelected={isSelected}
        issue={issue}
        readOnly={readOnly}
        slaHours={slaHours}
        slaWindow={slaWindow}
        teamSlug={teamSlug}
        onConflict={onConflict}
        onToggleSelect={onToggleSelect}
      />
    </div>
  );
}

function InlineQuickCreate({
  columnLabel,
  workflowId,
  onSubmit,
  onOpenFullModal,
  onClose,
}: {
  columnLabel: string;
  workflowId: string;
  onSubmit: (title: string) => Promise<void>;
  onOpenFullModal: (title: string) => void;
  onClose: () => void;
}) {
  const [title, setTitle] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  async function handleSubmit() {
    const trimmed = title.trim();

    if (!trimmed || submitting) return;
    setSubmitting(true);
    try {
      await onSubmit(trimmed);
      setTitle("");
      inputRef.current?.focus();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="rounded-lg border border-accent/50 bg-overlay p-2.5 shadow-sm">
      <input
        ref={inputRef}
        aria-label={`New issue title in ${columnLabel}`}
        className="w-full bg-transparent text-[13px] font-medium text-foreground outline-none placeholder:text-muted"
        disabled={submitting}
        placeholder={`Add to ${columnLabel}…`}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            void handleSubmit();
          } else if (e.key === "Escape") {
            e.preventDefault();
            onClose();
          }
        }}
      />
      <div className="mt-2 flex items-center justify-between gap-1.5">
        <button
          className="text-[11px] text-muted hover:text-foreground"
          type="button"
          onClick={() => {
            onOpenFullModal(title.trim());
            onClose();
          }}
        >
          More fields…
        </button>
        <div className="flex items-center gap-1">
          <Button
            className="h-6 px-2 text-[11px]"
            size="sm"
            variant="ghost"
            onPress={onClose}
          >
            Cancel
          </Button>
          <Button
            className="h-6 px-2.5 text-[11px]"
            isDisabled={!title.trim() || submitting}
            size="sm"
            variant="primary"
            onPress={() => void handleSubmit()}
          >
            {submitting ? "Adding…" : "Add"}
          </Button>
        </div>
      </div>
      <span className="sr-only">{workflowId}</span>
    </div>
  );
}

function Column({
  status,
  label,
  issues,
  color,
  avatar,
  groupBy,
  fields,
  teamSlug,
  onConflict,
  slaHours,
  slaWindow,
  workflowId,
  canCreate,
  collapsed,
  onToggleCollapse,
  quickCreateOpen,
  onOpenQuickCreate,
  onCloseQuickCreate,
  onQuickCreateSubmit,
  focusedId,
  selectedIds,
  readOnly,
  onFocusAndPeek,
  onToggleSelect,
}: {
  status: string;
  label: string;
  issues: BoardIssue[];
  color?: string;
  avatar?: { name: string | null; email: string; image: string | null };
  groupBy: BoardGroupBy;
  fields: BoardCardFields;
  teamSlug: string;
  onConflict: (id: string) => void;
  slaHours?: unknown;
  slaWindow?: SlaWindow;
  workflowId?: string;
  canCreate?: boolean;
  collapsed: boolean;
  onToggleCollapse: () => void;
  quickCreateOpen: boolean;
  onOpenQuickCreate: () => void;
  onCloseQuickCreate: () => void;
  onQuickCreateSubmit: (title: string) => Promise<void>;
  focusedId: string | null;
  selectedIds: Set<string>;
  readOnly: boolean;
  onFocusAndPeek: (id: string) => void;
  onToggleSelect: (id: string) => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: status });

  if (collapsed) {
    return (
      <div
        ref={setNodeRef}
        className={clsx(
          "flex h-full w-10 shrink-0 cursor-pointer flex-col items-center gap-2.5 rounded-xl border border-separator/60 bg-surface/65 py-3 transition-colors hover:border-separator hover:bg-surface",
          isOver && "border-accent/50 bg-accent/[0.06] ring-1 ring-accent/30",
        )}
        role="button"
        tabIndex={0}
        title={`Expand ${label} (${issues.length})`}
        onClick={onToggleCollapse}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onToggleCollapse();
          }
        }}
      >
        {groupBy === "priority" ? (
          <PriorityIcon priority={status as Priority} />
        ) : groupBy === "status" &&
          (status === "BACKLOG" ||
            status === "TODO" ||
            status === "IN_PROGRESS" ||
            status === "DONE" ||
            status === "CANCELLED") ? (
          <StatusIcon status={status as IssueStatus} />
        ) : avatar ? (
          <AssigneeAvatar
            email={avatar.email}
            image={avatar.image}
            name={avatar.name}
          />
        ) : (
          <span
            aria-hidden
            className="size-2.5 shrink-0 rounded-full"
            style={{ background: color ?? "var(--muted)" }}
          />
        )}
        <span className="text-[11px] font-medium tabular-nums text-muted">
          {issues.length}
        </span>
        <span
          className="mt-1 select-none text-[12px] font-medium tracking-tight text-muted"
          style={{ writingMode: "vertical-rl" }}
        >
          {label}
        </span>
      </div>
    );
  }

  return (
    <div
      ref={setNodeRef}
      className={clsx(
        "group/col flex h-full min-h-0 min-w-[268px] flex-1 basis-[280px] max-w-[440px] [[data-density=compact]_&]:min-w-[240px] [[data-density=compact]_&]:basis-[252px] flex-col rounded-xl border border-separator/75 bg-surface/80 transition-colors",
        isOver && "border-accent/50 bg-accent/[0.04] ring-1 ring-accent/25",
      )}
    >
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-separator/50 px-3">
        {groupBy === "priority" ? (
          <PriorityIcon priority={status as Priority} />
        ) : groupBy === "status" &&
          (status === "BACKLOG" ||
            status === "TODO" ||
            status === "IN_PROGRESS" ||
            status === "DONE" ||
            status === "CANCELLED") ? (
          <StatusIcon status={status as IssueStatus} />
        ) : avatar ? (
          <AssigneeAvatar
            email={avatar.email}
            image={avatar.image}
            name={avatar.name}
          />
        ) : (
          <span
            aria-hidden
            className="size-2.5 shrink-0 rounded-full ring-2 ring-background/80"
            style={{ background: color ?? "var(--muted)" }}
          />
        )}
        <h2
          className="min-w-0 truncate text-[13px] font-medium leading-none text-foreground"
          title={label}
        >
          {label}
        </h2>
        <span className="text-[12px] font-normal leading-none tabular-nums text-muted">
          {issues.length}
        </span>
        <div className="ml-auto flex items-center gap-0.5">
          {canCreate && workflowId ? (
            <Button
              isIconOnly
              aria-label={`New issue in ${label}`}
              className="h-6 w-6 min-w-0 text-muted opacity-70 transition-opacity hover:opacity-100 group-hover/col:opacity-100 data-[hover=true]:bg-default data-[hover=true]:text-foreground"
              size="sm"
              variant="ghost"
              onPress={onOpenQuickCreate}
            >
              <PlusIcon className="size-3.5" />
            </Button>
          ) : null}
          <Button
            isIconOnly
            aria-label={`Collapse ${label}`}
            className="h-6 w-6 min-w-0 text-muted opacity-45 transition-opacity group-hover/col:opacity-100 focus:opacity-100 data-[hover=true]:bg-default data-[hover=true]:text-foreground"
            size="sm"
            variant="ghost"
            onPress={onToggleCollapse}
          >
            <ChevronLeftIcon className="size-3.5" />
          </Button>
        </div>
      </div>

      <SortableContext
        items={issues.map((i) => i.id)}
        strategy={verticalListSortingStrategy}
      >
        <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-2 verk-scroll-thin">
          {quickCreateOpen && workflowId ? (
            <InlineQuickCreate
              columnLabel={label}
              workflowId={workflowId}
              onClose={onCloseQuickCreate}
              onOpenFullModal={(title) => {
                window.dispatchEvent(
                  new CustomEvent("verk:resume-draft", {
                    detail: {
                      id: "",
                      fields: { workflowStatusId: workflowId, title },
                    },
                  }),
                );
              }}
              onSubmit={onQuickCreateSubmit}
            />
          ) : null}

          {issues.length === 0 && !quickCreateOpen ? (
            <div className="flex min-h-[120px] flex-1 flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-separator/70 p-4 text-center text-[12px] text-muted">
              <span>No issues · Drop here</span>
              {canCreate && workflowId ? (
                <button
                  className="inline-flex h-7 items-center rounded-md px-2.5 text-[11px] font-medium text-muted transition-colors hover:bg-default hover:text-foreground"
                  type="button"
                  onClick={onOpenQuickCreate}
                >
                  + Add issue
                </button>
              ) : null}
            </div>
          ) : null}

          {issues.map((issue) => (
            <SortableCard
              key={issue.id}
              fields={fields}
              groupBy={groupBy}
              hasAnySelected={selectedIds.size > 0}
              isFocused={focusedId === issue.id}
              isSelected={selectedIds.has(issue.id)}
              issue={issue}
              readOnly={readOnly}
              slaHours={slaHours}
              slaWindow={slaWindow}
              teamSlug={teamSlug}
              onConflict={onConflict}
              onFocusAndPeek={() => onFocusAndPeek(issue.id)}
              onToggleSelect={() => onToggleSelect(issue.id)}
            />
          ))}

          {issues.length > 0 && canCreate && workflowId && !quickCreateOpen ? (
            <button
              className="mt-0.5 flex h-7 w-full items-center gap-1 rounded-md px-2 text-left text-[12px] font-medium text-muted opacity-0 transition-[opacity,background-color,color] group-hover/col:opacity-100 focus:opacity-100 hover:bg-default/70 hover:text-foreground"
              type="button"
              onClick={onOpenQuickCreate}
            >
              + Add issue
            </button>
          ) : null}
        </div>
      </SortableContext>
    </div>
  );
}

export function BoardView({
  teamId,
  teamSlug,
  teamName,
  initialIssues,
  columns = BOARD_COLUMNS,
  columnLabels,
  columnStatus,
  columnWorkflowIds,
  columnColors,
  columnAvatars,
  groupBy = "status",
  sortBy = "manual",
  workflows = [],
  members = [],
  filters,
  slaHours,
  slaWindow,
  readOnly = false,
  canCreate = false,
  clearFiltersHref,
}: {
  teamId: string;
  teamSlug: string;
  teamName: string;
  initialIssues: BoardIssue[];
  columns?: string[];
  columnLabels?: Record<string, string>;
  columnStatus?: Record<string, IssueStatus>;
  columnWorkflowIds?: Record<string, string>;
  columnColors?: Record<string, string | null>;
  columnAvatars?: Record<
    string,
    { name: string | null; email: string; image: string | null }
  >;
  groupBy?: BoardGroupBy;
  sortBy?: BoardSortBy;
  workflows?: { id: string; name: string; key?: string }[];
  members?: { id: string; name: string | null; email: string }[];
  filters?: {
    cycleId?: string;
    priority?: string;
    search?: string;
    labelIds?: string[];
    workflowStatusId?: string;
  };
  slaHours?: unknown;
  slaWindow?: SlaWindow;
  readOnly?: boolean;
  canCreate?: boolean;
  clearFiltersHref?: string;
}) {
  const router = useRouter();
  const { prefs, update: updatePrefs } = useBoardPrefs(teamId);
  const [issues, setIssues] = useState(() => uniqueBoardIssues(initialIssues));
  const [activeId, setActiveId] = useState<string | null>(null);
  const [conflictIssue, setConflictIssue] = useState<LocalIssue | null>(null);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [peekOpen, setPeekOpen] = useState(false);
  const [quickCreateCol, setQuickCreateCol] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [picker, setPicker] = useState<
    "status" | "priority" | "assignee" | null
  >(null);

  useEffect(() => {
    setIssues(uniqueBoardIssues(initialIssues));
  }, [initialIssues]);

  const columnIds = columns.length ? columns : BOARD_COLUMNS;
  const keyboardCoordinates = useMemo(
    () => makeBoardKeyboardCoordinates(columnIds),
    // The column set is what identifies the getter; its contents are its identity.

    [columnIds.join("|")],
  );

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: {
        distance: readOnly ? Number.POSITIVE_INFINITY : 6,
      },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: keyboardCoordinates,
      // Space peeks and Enter opens the issue app-wide, so keyboard drags get their
      // own pick-up key; Enter/Space still drop an active drag (handled above).
      keyboardCodes: {
        start: ["KeyM"],
        cancel: ["Escape"],
        end: ["Enter", "Space"],
      },
    }),
  );

  useEffect(() => {
    if (!isOfflineEnabled()) return;

    void upsertTeam({ id: teamId, slug: teamSlug, name: teamName });
    let ready = false;
    const refresh = () => {
      if (!ready) return;
      void listLocalIssues(teamId, filters).then((rows) => {
        const metaById = new Map(
          initialIssues.map((issue) => [issue.id, issue]),
        );

        setIssues(
          uniqueBoardIssues(
            rows
              // The offline cache can't evaluate a workflow-status filter, so the
              // filtered server set is the truth: hide rows it didn't include,
              // except local-only work (offline creates and pending edits).
              .filter(
                (row) =>
                  !filters?.workflowStatusId ||
                  metaById.has(row.id) ||
                  row.syncStatus === "pending",
              )
              .map((row) => {
                const meta = metaById.get(row.id);

                return {
                  id: row.id,
                  number: row.number,
                  title: row.title,
                  description: row.description,
                  status: row.status as IssueStatus,
                  workflowStatusId: meta?.workflowStatusId,
                  columnKey:
                    groupBy === "status"
                      ? localRowColumnKey(row, meta)
                      : groupBy === "priority"
                        ? row.priority
                        : groupBy === "assignee"
                          ? (row.assigneeId ?? "none")
                          : (row.projectId ?? "none"),
                  priority: row.priority as Priority,
                  estimate: row.estimate ?? meta?.estimate,
                  dueDate: row.dueDate ?? meta?.dueDate,
                  projectId: row.projectId ?? meta?.projectId,
                  projectName: meta?.projectName ?? null,
                  subIssueTotal: meta?.subIssueTotal,
                  subIssueDone: meta?.subIssueDone,
                  commentCount: meta?.commentCount,
                  order: row.order,
                  revision: row.revision,
                  syncStatus: row.syncStatus,
                  createdAt: row.createdAt ?? meta?.createdAt,
                  assigneeId: row.assigneeId,
                  assignee: row.assignee ?? null,
                  labels: meta?.labels ?? [],
                };
              }),
          ),
        );
      });
    };

    const unsub = subscribeIssues(refresh);

    void hydrateIssuesFromServer(
      teamId,
      initialIssues.map(
        (issue) =>
          ({
            ...issue,
            number: issue.number ?? 0,
            teamId,
          }) as ServerIssue,
      ),
    ).then(() => {
      ready = true;
      refresh();
      void pullDelta(teamId);
    });

    const onFocus = () => {
      if (ready) void pullDelta(teamId);
    };

    window.addEventListener("focus", onFocus);
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") void pullDelta(teamId);
    }, 60_000);

    return () => {
      unsub();
      window.removeEventListener("focus", onFocus);
      window.clearInterval(interval);
    };
  }, [teamId, teamSlug, teamName, initialIssues, filters, groupBy]);

  const byStatus = useMemo(() => {
    const map = Object.fromEntries(
      columnIds.map((s) => [s, [] as BoardIssue[]]),
    ) as Record<string, BoardIssue[]>;

    for (const issue of issues) {
      const key = issue.columnKey ?? issue.status;

      if (map[key]) map[key].push(issue);
    }
    for (const status of columnIds) {
      map[status] = sortColumnIssues(map[status], sortBy);
    }

    return map;
  }, [issues, columnIds, sortBy]);

  const visibleColumns = useMemo(() => {
    if (prefs.showEmptyColumns || activeId) return columnIds;

    return columnIds.filter(
      (col) => (byStatus[col]?.length ?? 0) > 0 || quickCreateCol === col,
    );
  }, [columnIds, byStatus, prefs.showEmptyColumns, activeId, quickCreateCol]);

  const flatIssues = useMemo(
    () => visibleColumns.flatMap((s) => byStatus[s] ?? []),
    [visibleColumns, byStatus],
  );

  const {remember,capture}=useIssueView(teamSlug,"board",flatIssues,setFocusedId);
  const focusedIndex = useMemo(() => {
    if (!flatIssues.length || !focusedId) return -1;

    return flatIssues.findIndex((i) => i.id === focusedId);
  }, [flatIssues, focusedId]);

  const activeFocusIndex =
    focusedIndex >= 0 ? focusedIndex : flatIssues.length ? 0 : -1;

  const peekIssue =
    activeFocusIndex >= 0 ? (flatIssues[activeFocusIndex] ?? null) : null;

  function moveFocusVertical(delta: number) {
    if (!flatIssues.length) return;
    const base =
      focusedIndex >= 0 ? focusedIndex : delta > 0 ? -1 : flatIssues.length;
    const nextIdx = Math.max(0, Math.min(flatIssues.length - 1, base + delta));

    setFocusedId(flatIssues[nextIdx]!.id);
  }

  function moveFocusHorizontal(delta: number) {
    if (!flatIssues.length) return;
    const nonEmptyCols = visibleColumns.filter(
      (c) => (byStatus[c]?.length ?? 0) > 0,
    );

    if (!nonEmptyCols.length) return;
    if (focusedIndex < 0) {
      const firstCol = delta > 0 ? nonEmptyCols[0]! : nonEmptyCols.at(-1)!;
      const firstItem = byStatus[firstCol]?.[0];

      if (firstItem) setFocusedId(firstItem.id);

      return;
    }
    const current = flatIssues[focusedIndex];
    const currentCol = current?.columnKey ?? visibleColumns[0];
    const colIdx = Math.max(0, nonEmptyCols.indexOf(currentCol!));
    const targetCol =
      nonEmptyCols[
        Math.max(0, Math.min(nonEmptyCols.length - 1, colIdx + delta))
      ];
    const colItems = byStatus[targetCol!] ?? [];

    if (!colItems.length) return;
    const rowIdx = current
      ? Math.max(
          0,
          (byStatus[currentCol!] ?? []).findIndex((i) => i.id === current.id),
        )
      : 0;

    setFocusedId(colItems[Math.min(rowIdx, colItems.length - 1)]!.id);
  }

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (isTypingTarget(e.target)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (chord.goArmed || e.defaultPrevented) return;
      if (picker) return;
      if (!flatIssues.length) return;

      if (e.key === "j" || e.key === "J" || e.key === "ArrowDown") {
        e.preventDefault();
        moveFocusVertical(1);
      } else if (e.key === "k" || e.key === "K" || e.key === "ArrowUp") {
        e.preventDefault();
        moveFocusVertical(-1);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        moveFocusHorizontal(1);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        moveFocusHorizontal(-1);
      } else if (e.key === " " || e.code === "Space") {
        e.preventDefault();
        if (!peekOpen && activeFocusIndex >= 0) {
          setFocusedId(flatIssues[activeFocusIndex]!.id);
        }
        setPeekOpen((o) => !o);
      } else if (e.key === "Escape") {
        if (peekOpen) setPeekOpen(false);
        else if (quickCreateCol) setQuickCreateCol(null);
        else if (selectedIds.size) setSelectedIds(new Set());
        else if (focusedId) setFocusedId(null);
      } else if (
        e.key === "Enter" &&
        focusedIndex >= 0 &&
        flatIssues[focusedIndex]?.number != null
      ) {
        e.preventDefault();
        remember(flatIssues[focusedIndex]!.number);
        router.push(
          `/t/${teamSlug}/issues/${flatIssues[focusedIndex]!.number}`,
        );
      } else if (!readOnly && (e.key === "x" || e.key === "X")) {
        e.preventDefault();
        const target =
          activeFocusIndex >= 0 ? flatIssues[activeFocusIndex] : null;

        if (!target) return;
        setFocusedId(target.id);
        setSelectedIds((prev) => {
          const next = new Set(prev);

          if (next.has(target.id)) next.delete(target.id);
          else next.add(target.id);

          return next;
        });
      } else if (
        !readOnly &&
        (e.key === "s" || e.key === "p" || e.key === "a")
      ) {
        e.preventDefault();
        if (activeFocusIndex >= 0 && focusedIndex < 0) {
          setFocusedId(flatIssues[activeFocusIndex]!.id);
        }
        setPicker(
          e.key === "s" ? "status" : e.key === "p" ? "priority" : "assignee",
        );
      }
    }

    window.addEventListener("keydown", onKey);

    return () => window.removeEventListener("keydown", onKey);
  });

  const activeIssue = issues.find((i) => i.id === activeId) ?? null;

  async function openConflict(id: string) {
    const local = await getLocalIssue(teamId, id);

    if (local?.syncStatus === "conflict") setConflictIssue(local);
  }

  async function handleQuickCreate(colKey: string, title: string) {
    const status = columnStatus?.[colKey] ?? ("BACKLOG" as IssueStatus);
    const workflowStatusId = columnWorkflowIds?.[colKey] ?? null;

    if (
      isOfflineEnabled() &&
      typeof navigator !== "undefined" &&
      !navigator.onLine
    ) {
      await createIssueLocal(teamId, {
        title,
        status,
        priority: (filters?.priority as Priority) ?? "NONE",
        cycleId: filters?.cycleId ?? null,
      });

      return;
    }

    const formData = new FormData();

    formData.set("title", title);
    formData.set("status", status);
    if (workflowStatusId) formData.set("workflowStatusId", workflowStatusId);
    if (filters?.cycleId) formData.set("cycleId", filters.cycleId);
    if (filters?.priority) formData.set("priority", filters.priority);

    const { createIssueAction } = await import("@/lib/actions/issues");
    const res = await createIssueAction(teamSlug, formData);

    if (!("error" in res)) {
      router.refresh();
    }
  }

  async function applyQuickEdit(patch: Record<string, unknown>) {
    const targetIds =
      selectedIds.size > 0 ? [...selectedIds] : peekIssue ? [peekIssue.id] : [];

    if (!targetIds.length) return;
    setPicker(null);

    setIssues((curr) =>
      curr.map((item) =>
        targetIds.includes(item.id)
          ? applyPatchToIssue(item, patch, {
              groupBy,
              workflows,
              members,
              columnStatus,
            })
          : item,
      ),
    );

    if (targetIds.length === 1) {
      // Queue through the outbox so quick edits share the offline/revision flow
      // with drags; rows missing from the cache fall back to a direct PATCH.
      const queued = isOfflineEnabled()
        ? await updateIssueLocal(
            teamId,
            targetIds[0],
            patch as UpdateIssueLocalPatch,
          )
        : undefined;

      if (!queued) {
        await fetch(`/api/teams/${teamId}/issues/${targetIds[0]}`, {
          method: "PATCH",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patch),
        });
      }
    } else {
      const { bulkIssuesAction } = await import("@/lib/actions/issues");

      await bulkIssuesAction(teamSlug, {
        ids: targetIds,
        action: "update",
        patch,
      });
      setSelectedIds(new Set());
    }
    router.refresh();
  }

  // Escape during a pointer drag: dnd-kit only ends pointer drags on pointerup, so
  // mark the drop as cancelled and clear the overlay immediately instead of leaving a
  // frozen ghost card until the next click.
  const dragCancelledRef = useRef(false);
  // Set on pick-up: a keyboard drag has no pointer, so collision detection measures
  // the dragged card instead (see detectBoardCollisions).
  const keyboardDragRef = useRef(false);
  const collisionDetection = useCallback<CollisionDetection>(
    (args) => detectBoardCollisions(args, keyboardDragRef.current),
    [],
  );

  useEffect(() => {
    if (!activeId) return;

    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;

      dragCancelledRef.current = true;
      setActiveId(null);
    };

    window.addEventListener("keydown", onKey);

    return () => window.removeEventListener("keydown", onKey);
  }, [activeId]);

  function onDragStart(event: DragStartEvent) {
    if (readOnly) return;
    dragCancelledRef.current = false;
    // The KeyboardSensor is started by a key press; a pointer drag by a pointer event.
    keyboardDragRef.current = Boolean(
      event.activatorEvent &&
      typeof KeyboardEvent !== "undefined" &&
      event.activatorEvent instanceof KeyboardEvent,
    );
    setActiveId(String(event.active.id));
  }

  async function onDragEnd(event: DragEndEvent) {
    setActiveId(null);
    if (readOnly) return;

    if (dragCancelledRef.current) {
      dragCancelledRef.current = false;

      return;
    }

    const { active, over } = event;

    if (!over) return;

    const issueId = String(active.id);
    const issue = issues.find((i) => i.id === issueId);

    if (!issue) return;

    const overId = String(over.id);

    // Dropped back onto itself — a no-op. Without this guard the card would be
    // reordered to the end of its column and a write would be fired.
    if (overId === issueId) return;

    let nextKey = issue.columnKey ?? issue.status;

    if (columnIds.includes(overId)) {
      nextKey = overId;
    } else {
      const overIssue = issues.find((i) => i.id === overId);

      if (overIssue) nextKey = overIssue.columnKey ?? overIssue.status;
    }

    const columnIssues = issues
      .filter((i) => (i.columnKey ?? i.status) === nextKey && i.id !== issueId)
      .sort((a, b) => a.order - b.order);

    let insertAt = columnIssues.length;

    if (!columnIds.includes(overId)) {
      const idx = columnIssues.findIndex((i) => i.id === overId);

      if (idx >= 0) insertAt = idx;
    }

    const before = columnIssues[insertAt - 1];
    const after = columnIssues[insertAt];
    let order: number;

    if (!before && !after) order = 1;
    else if (!before && after) order = after.order - 1;
    else if (before && !after) order = before.order + 1;
    else order = ((before?.order ?? 0) + (after?.order ?? 0)) / 2;

    if (groupBy !== "status") {
      const field =
        groupBy === "assignee"
          ? "assigneeId"
          : groupBy === "project"
            ? "projectId"
            : "priority";
      const value = nextKey === "none" ? null : nextKey;
      const snapshot = issues;

      setIssues((curr) =>
        curr.map((item) =>
          item.id === issueId
            ? {
                ...item,
                columnKey: nextKey,
                order,
                syncStatus: "pending",
                ...(groupBy === "priority"
                  ? { priority: nextKey as Priority }
                  : {}),
                ...(groupBy === "assignee"
                  ? {
                      assigneeId: value,
                      assignee: value
                        ? (() => {
                            const m = members.find((u) => u.id === value);

                            return m
                              ? {
                                  id: m.id,
                                  name: m.name,
                                  email: m.email,
                                  image: null,
                                }
                              : item.assignee;
                          })()
                        : null,
                    }
                  : {}),
                ...(groupBy === "project"
                  ? {
                      projectId: value,
                      projectName: value
                        ? (columnLabels?.[value] ?? null)
                        : null,
                    }
                  : {}),
              }
            : item,
        ),
      );

      if (isOfflineEnabled()) {
        // Queue through the outbox so the write carries the cached revision
        // (If-Match), works offline, and follows the same pending/conflict flow
        // as status drags. Falls back to a direct PATCH for rows not in cache.
        const queued = await updateIssueLocal(teamId, issueId, {
          [field]: value,
          order,
        } as UpdateIssueLocalPatch);

        if (!queued) {
          const res = await fetch(`/api/teams/${teamId}/issues/${issueId}`, {
            method: "PATCH",
            credentials: "same-origin",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ [field]: value, order }),
          });

          if (!res.ok) setIssues(snapshot);
        }

        return;
      }

      const res = await fetch(`/api/teams/${teamId}/issues/${issueId}`, {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ [field]: value, order }),
      });

      if (!res.ok) setIssues(snapshot);

      return;
    }

    const nextStatus = columnStatus?.[nextKey] ?? (nextKey as IssueStatus);
    const snapshot = issues;

    setIssues((curr) =>
      curr.map((i) =>
        i.id === issueId
          ? {
              ...i,
              status: nextStatus,
              workflowStatusId:
                columnWorkflowIds?.[nextKey] ?? i.workflowStatusId,
              columnKey: nextKey,
              order,
              syncStatus: "pending",
            }
          : i,
      ),
    );

    if (isOfflineEnabled()) {
      await reorderIssueLocal(teamId, issueId, nextStatus, order, nextKey);
    } else {
      const { reorderIssueAction } = await import("@/lib/actions/issues");
      const result = await reorderIssueAction(
        teamSlug,
        issueId,
        nextStatus,
        order,
        columnWorkflowIds?.[nextKey],
      );

      if (result?.error) {
        setIssues(snapshot);
      } else {
        setIssues((curr) =>
          curr.map((i) =>
            i.id === issueId ? { ...i, syncStatus: "synced" } : i,
          ),
        );
      }
    }
  }

  const pickerOptions: QuickPickerOption[] =
    picker === "status"
      ? workflows.map((w) => ({ value: w.id, label: w.name }))
      : picker === "priority"
        ? Object.entries(PRIORITY_LABELS).map(([value, label]) => ({
            value,
            label,
          }))
        : [
            { value: "", label: "Unassigned" },
            ...members.map((m) => ({
              value: m.id,
              label: m.name ?? m.email,
              hint: m.name ? m.email : undefined,
            })),
          ];

  return (
    <div data-issue-view="board" onClickCapture={capture} className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
      {issues.length === 0 && clearFiltersHref ? (
        <div className="mx-4 mt-3 flex shrink-0 items-center justify-between gap-3 rounded-lg border border-separator bg-surface px-3.5 py-2 text-[13px]">
          <span className="text-muted">
            No issues match the current search or filters.
          </span>
          <NextLink
            className="shrink-0 rounded-md bg-accent px-2.5 py-1 text-[12px] font-medium text-accent-foreground transition-opacity hover:opacity-90"
            href={clearFiltersHref}
          >
            Clear filters
          </NextLink>
        </div>
      ) : null}

      <DndContext
        accessibility={{
          // dnd-kit's default text tells people to pick up with the space bar, which
          // peeks the issue on this board. These are the keys the board really uses.
          screenReaderInstructions: {
            draggable:
              "To pick up a card, press M. Use the arrow keys to move it — left and right change the column — then press Enter or Space to drop it, or Escape to cancel.",
          },
        }}
        collisionDetection={collisionDetection}
        sensors={sensors}
        onDragCancel={() => setActiveId(null)}
        onDragEnd={onDragEnd}
        onDragStart={onDragStart}
      >
        <div className="flex min-h-0 flex-1 gap-3 overflow-x-auto overflow-y-hidden px-4 py-3 verk-scroll-thin">
          {visibleColumns.map((status) => (
            <Column
              key={status}
              avatar={columnAvatars?.[status]}
              canCreate={canCreate && !readOnly && groupBy === "status"}
              collapsed={prefs.collapsedColumns.includes(status)}
              color={columnColors?.[status] ?? undefined}
              fields={prefs.fields}
              focusedId={focusedId}
              groupBy={groupBy}
              issues={byStatus[status] ?? []}
              label={
                columnLabels?.[status] ??
                STATUS_LABELS[status as IssueStatus] ??
                status
              }
              quickCreateOpen={quickCreateCol === status}
              readOnly={readOnly}
              selectedIds={selectedIds}
              slaHours={slaHours}
              slaWindow={slaWindow}
              status={status}
              teamSlug={teamSlug}
              workflowId={columnWorkflowIds?.[status]}
              onCloseQuickCreate={() => setQuickCreateCol(null)}
              onConflict={(id) => void openConflict(id)}
              onFocusAndPeek={(id) => {
                setFocusedId(id);
                setPeekOpen(true);
              }}
              onOpenQuickCreate={() => setQuickCreateCol(status)}
              onQuickCreateSubmit={(title) => handleQuickCreate(status, title)}
              onToggleCollapse={() =>
                updatePrefs((curr) => ({
                  ...curr,
                  collapsedColumns: curr.collapsedColumns.includes(status)
                    ? curr.collapsedColumns.filter((c) => c !== status)
                    : [...curr.collapsedColumns, status],
                }))
              }
              onToggleSelect={(id) =>
                setSelectedIds((prev) => {
                  const next = new Set(prev);

                  if (next.has(id)) next.delete(id);
                  else next.add(id);

                  return next;
                })
              }
            />
          ))}
        </div>

        <DragOverlay>
          {activeIssue ? (
            <div className="w-[296px] rotate-[1.5deg] scale-[1.02] rounded-lg border border-accent/50 bg-overlay p-3 shadow-2xl ring-2 ring-accent/25">
              <BoardCardContent
                readOnly
                fields={prefs.fields}
                groupBy={groupBy}
                issue={activeIssue}
                slaHours={slaHours}
                slaWindow={slaWindow}
                teamSlug={teamSlug}
              />
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>

      {selectedIds.size > 0 && !readOnly ? (
        <div className="pointer-events-none fixed inset-x-0 bottom-4 z-40 flex justify-center px-4">
          <div className="pointer-events-auto flex items-center gap-2 rounded-full border border-separator bg-background/95 px-3 py-1.5 shadow-xl backdrop-blur-md">
            <span className="text-[12px] font-semibold tabular-nums text-foreground">
              {selectedIds.size} selected
            </span>
            <span className="h-3.5 w-px bg-separator" />
            <Button
              className="h-6 px-2 text-[12px]"
              size="sm"
              variant="ghost"
              onPress={() => setPicker("status")}
            >
              Status
            </Button>
            <Button
              className="h-6 px-2 text-[12px]"
              size="sm"
              variant="ghost"
              onPress={() => setPicker("priority")}
            >
              Priority
            </Button>
            <Button
              className="h-6 px-2 text-[12px]"
              size="sm"
              variant="ghost"
              onPress={() => setPicker("assignee")}
            >
              Assignee
            </Button>
            <Button
              isIconOnly
              aria-label="Clear selection"
              className="h-6 w-6 min-w-0 text-muted"
              size="sm"
              variant="ghost"
              onPress={() => setSelectedIds(new Set())}
            >
              <XMarkIcon className="size-3.5" />
            </Button>
          </div>
        </div>
      ) : null}

      {picker ? (
        <QuickPicker
          options={pickerOptions}
          title={
            picker === "status"
              ? "Set status…"
              : picker === "priority"
                ? "Set priority…"
                : "Assign to…"
          }
          onClose={() => setPicker(null)}
          onPick={(value) => {
            if (picker === "status") {
              void applyQuickEdit({ workflowStatusId: value });
            } else if (picker === "priority") {
              void applyQuickEdit({ priority: value });
            } else {
              void applyQuickEdit({ assigneeId: value || null });
            }
          }}
        />
      ) : null}

      {peekOpen && peekIssue ? (
        <IssuePeek
          issue={peekIssue}
          members={members}
          positionLabel={
            flatIssues.length
              ? `${focusedIndex + 1} / ${flatIssues.length}`
              : undefined
          }
          teamId={teamId}
          teamSlug={teamSlug}
          workflows={workflows}
          onClose={() => setPeekOpen(false)}
          onNext={
            focusedIndex < flatIssues.length - 1
              ? () => moveFocusVertical(1)
              : undefined
          }
          onPrev={focusedIndex > 0 ? () => moveFocusVertical(-1) : undefined}
          onUpdated={(issueId, patch) => {
            setIssues((curr) =>
              curr.map((item) =>
                item.id === issueId
                  ? applyPatchToIssue(item, patch, {
                      groupBy,
                      workflows,
                      members,
                      columnStatus,
                    })
                  : item,
              ),
            );
          }}
        />
      ) : null}

      {conflictIssue ? (
        <ConflictModal
          issue={conflictIssue}
          teamId={teamId}
          onClose={() => setConflictIssue(null)}
        />
      ) : null}
    </div>
  );
}
