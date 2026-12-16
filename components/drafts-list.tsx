"use client";

import type { DraftFields } from "@/lib/drafts";
import type { IssueStatus, Priority } from "@/lib/generated/prisma/client";

import {
  ArrowPathIcon,
  CalendarIcon,
  CheckIcon,
  DocumentTextIcon,
  FolderIcon,
  MagnifyingGlassIcon,
  PencilSquareIcon,
  PlusIcon,
  TrashIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import { Button, Input } from "@heroui/react";
import clsx from "clsx";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";

import { EmptyState } from "@/components/empty-state";
import { PriorityIcon, StatusChip } from "@/components/status-chip";
import { deleteDraftAction, publishDraftAction } from "@/lib/actions/drafts";

export type DraftRow = {
  id: string;
  title: string;
  fields: DraftFields;
  updatedAt: string;
};

export type DraftLookups = {
  labels: Record<string, { name: string; color: string | null }>;
  projects: Record<string, string>;
  cycles: Record<string, string>;
  members: Record<string, string>;
};

const EMPTY_LOOKUPS: DraftLookups = {
  labels: {},
  projects: {},
  cycles: {},
  members: {},
};

const VALID_STATUSES = new Set<IssueStatus>([
  "BACKLOG",
  "TODO",
  "IN_PROGRESS",
  "DONE",
  "CANCELLED",
]);

const VALID_PRIORITIES = new Set<Priority>([
  "NONE",
  "URGENT",
  "HIGH",
  "MEDIUM",
  "LOW",
]);

const SAVED_FORMAT = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "UTC",
});

function formatSaved(iso: string): string {
  const date = new Date(iso);

  return Number.isNaN(date.getTime()) ? iso : SAVED_FORMAT.format(date);
}

export function DraftsList({
  teamSlug,
  drafts,
  lookups = EMPTY_LOOKUPS,
}: {
  teamSlug: string;
  drafts: DraftRow[];
  lookups?: DraftLookups;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);

  const visibleDrafts = useMemo(() => {
    const q = query.trim().toLowerCase();

    if (!q) return drafts;

    return drafts.filter((draft) => {
      const desc = draft.fields.description?.toLowerCase() ?? "";
      const project = draft.fields.projectId
        ? (lookups.projects[draft.fields.projectId]?.toLowerCase() ?? "")
        : "";
      const cycle = draft.fields.cycleId
        ? (lookups.cycles[draft.fields.cycleId]?.toLowerCase() ?? "")
        : "";

      return (
        draft.title.toLowerCase().includes(q) ||
        desc.includes(q) ||
        project.includes(q) ||
        cycle.includes(q)
      );
    });
  }, [drafts, query, lookups]);

  function openCreateDialog() {
    window.dispatchEvent(new CustomEvent("verk:create-issue"));
  }

  function resume(draft: DraftRow) {
    window.dispatchEvent(
      new CustomEvent("verk:resume-draft", {
        detail: { id: draft.id, fields: draft.fields },
      }),
    );
  }

  function publish(id: string) {
    setError(null);
    setBusyId(id);
    startTransition(async () => {
      const result = await publishDraftAction(teamSlug, id);

      setBusyId(null);
      if ("error" in result) {
        setError(result.error ?? "Could not publish the draft");

        return;
      }
      router.push(`/t/${teamSlug}/issues/${result.number}`);
    });
  }

  function remove(id: string) {
    setError(null);
    setBusyId(id);
    setConfirmDeleteId(null);
    startTransition(async () => {
      const result = await deleteDraftAction(teamSlug, id);

      setBusyId(null);
      if ("error" in result) setError(result.error ?? "Could not delete");
      else router.refresh();
    });
  }

  if (!drafts.length) {
    return (
      <div className="verk-scroll-thin min-h-0 flex-1 overflow-y-auto px-4 py-8 md:px-6">
        <div className="mx-auto max-w-4xl rounded-xl border border-separator bg-overlay shadow-sm">
          <EmptyState
            action={
              <Button
                className="h-7 text-[12px]"
                size="sm"
                variant="primary"
                onPress={openCreateDialog}
              >
                <PlusIcon className="mr-1 size-3.5" />
                New issue draft
              </Button>
            }
            description="Open New issue and choose Save draft to keep unfinished work private until you are ready to publish."
            title="No drafts saved"
          />
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* Sub-toolbar: Search & New Draft */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2.5 border-b border-separator bg-background/95 px-4 py-2 backdrop-blur-md">
        <div className="relative flex items-center">
          <MagnifyingGlassIcon className="pointer-events-none absolute left-2.5 size-3.5 text-muted" />
          <Input
            aria-label="Search drafts"
            className="h-7 w-56 pl-7 pr-7 text-[12px] sm:w-64"
            placeholder="Search drafts…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query ? (
            <button
              aria-label="Clear search"
              className="absolute right-1.5 rounded-md p-0.5 text-muted hover:text-foreground"
              type="button"
              onClick={() => setQuery("")}
            >
              <XMarkIcon className="size-3.5" />
            </button>
          ) : null}
        </div>

        <Button
          className="h-7 text-[12px]"
          size="sm"
          variant="primary"
          onPress={openCreateDialog}
        >
          <PlusIcon className="mr-1 size-3.5" />
          New issue
        </Button>
      </div>

      {/* Scrollable Cards */}
      <div className="verk-scroll-thin min-h-0 flex-1 overflow-y-auto px-4 py-5 md:px-6">
        <div className="mx-auto w-full max-w-4xl space-y-3">
          {error ? (
            <div
              className="flex items-center justify-between gap-2 rounded-lg border border-danger/30 bg-danger-soft px-3.5 py-2 text-[13px] text-danger-soft-foreground"
              role="alert"
            >
              <span>{error}</span>
              <button
                aria-label="Dismiss error"
                className="rounded-md p-0.5 hover:bg-danger/15"
                type="button"
                onClick={() => setError(null)}
              >
                <XMarkIcon className="size-3.5" />
              </button>
            </div>
          ) : null}

          {visibleDrafts.length === 0 ? (
            <div className="rounded-xl border border-separator bg-overlay px-6 py-10 text-center shadow-sm">
              <p className="text-[13px] font-medium text-foreground">
                No matching drafts
              </p>
              <p className="mt-1 text-[12px] text-muted">
                No saved drafts matched “{query}”.
              </p>
              <Button
                className="mt-3"
                size="sm"
                variant="secondary"
                onPress={() => setQuery("")}
              >
                Clear search
              </Button>
            </div>
          ) : (
            <ul className="space-y-2.5">
              {visibleDrafts.map((draft) => {
                const isBusy = pending && busyId === draft.id;
                const isConfirming = confirmDeleteId === draft.id;
                const status =
                  draft.fields.status &&
                  VALID_STATUSES.has(draft.fields.status as IssueStatus)
                    ? (draft.fields.status as IssueStatus)
                    : null;
                const priority =
                  draft.fields.priority &&
                  VALID_PRIORITIES.has(draft.fields.priority as Priority)
                    ? (draft.fields.priority as Priority)
                    : null;
                const hasExplicitTitle = Boolean(draft.fields.title?.trim());
                const projectName = draft.fields.projectId
                  ? lookups.projects[draft.fields.projectId]
                  : null;
                const cycleName = draft.fields.cycleId
                  ? lookups.cycles[draft.fields.cycleId]
                  : null;
                const assigneeName = draft.fields.assigneeId
                  ? lookups.members[draft.fields.assigneeId]
                  : null;
                const labelItems = (draft.fields.labelIds ?? [])
                  .map((id) => ({ id, info: lookups.labels[id] }))
                  .filter(
                    (
                      entry,
                    ): entry is {
                      id: string;
                      info: { name: string; color: string | null };
                    } => Boolean(entry.info),
                  );
                const estimate =
                  draft.fields.estimate && draft.fields.estimate !== "NONE"
                    ? draft.fields.estimate
                    : null;
                const snippet = draft.fields.description
                  ?.replace(/\s+/g, " ")
                  .trim();

                return (
                  <li
                    key={draft.id}
                    className="rounded-xl border border-separator bg-overlay p-4 shadow-sm transition-colors hover:border-separator"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="flex size-5 shrink-0 items-center justify-center rounded-md border border-separator bg-surface text-muted">
                            <DocumentTextIcon className="size-3" />
                          </span>
                          {priority && priority !== "NONE" ? (
                            <PriorityIcon priority={priority} />
                          ) : null}
                          <button
                            className={clsx(
                              "min-w-0 truncate text-left text-[14px] font-medium transition-colors hover:text-accent",
                              hasExplicitTitle
                                ? "text-foreground"
                                : "italic text-muted",
                            )}
                            type="button"
                            onClick={() => resume(draft)}
                          >
                            {draft.title}
                          </button>
                          {status ? <StatusChip quiet status={status} /> : null}
                          {!hasExplicitTitle ? (
                            <span className="rounded-full border border-warning/30 bg-warning-soft px-2 py-px text-[11px] font-medium text-warning-soft-foreground">
                              Needs title to publish
                            </span>
                          ) : null}
                        </div>

                        {snippet ? (
                          <p className="line-clamp-2 text-[12px] leading-relaxed text-muted">
                            {snippet}
                          </p>
                        ) : null}

                        <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[11px] text-muted">
                          <span>Saved {formatSaved(draft.updatedAt)}</span>

                          {projectName ? (
                            <span className="inline-flex items-center gap-1 rounded-md border border-separator/70 bg-surface px-1.5 py-px text-[11px]">
                              <FolderIcon className="size-3 shrink-0" />
                              {projectName}
                            </span>
                          ) : null}

                          {cycleName ? (
                            <span className="inline-flex items-center gap-1 rounded-md border border-separator/70 bg-surface px-1.5 py-px text-[11px]">
                              <ArrowPathIcon className="size-3 shrink-0" />
                              {cycleName}
                            </span>
                          ) : null}

                          {estimate ? (
                            <span className="rounded-md border border-separator bg-surface px-1.5 py-px font-mono text-[11px]">
                              {estimate}
                            </span>
                          ) : null}

                          {draft.fields.dueDate ? (
                            <span className="inline-flex items-center gap-1 rounded-md border border-separator/70 bg-surface px-1.5 py-px text-[11px] tabular-nums">
                              <CalendarIcon className="size-3 shrink-0" />
                              {draft.fields.dueDate.slice(0, 10)}
                            </span>
                          ) : null}

                          {assigneeName ? (
                            <span className="rounded-md border border-separator/70 bg-surface px-1.5 py-px text-[11px] text-foreground/80">
                              {assigneeName}
                            </span>
                          ) : null}

                          {labelItems.map(({ id, info }) => {
                            const color = info.color ?? "var(--muted)";

                            return (
                              <span
                                key={id}
                                className="inline-flex items-center gap-1 rounded-full border px-1.5 py-px text-[11px] font-medium leading-4 text-foreground/85"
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
                                {info.name}
                              </span>
                            );
                          })}
                        </div>
                      </div>

                      {/* Actions */}
                      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                        <Button
                          className="h-7 px-2.5 text-[12px]"
                          isDisabled={pending}
                          size="sm"
                          variant="secondary"
                          onPress={() => resume(draft)}
                        >
                          <PencilSquareIcon className="mr-1 size-3.5" />
                          Resume
                        </Button>
                        <Button
                          className="h-7 px-2.5 text-[12px]"
                          isDisabled={pending || !hasExplicitTitle}
                          size="sm"
                          variant="primary"
                          onPress={() => publish(draft.id)}
                        >
                          <CheckIcon className="mr-1 size-3.5" />
                          {isBusy ? "Publishing…" : "Create issue"}
                        </Button>
                        {isConfirming ? (
                          <div className="flex items-center gap-1">
                            <Button
                              className="h-7 px-2 text-[12px]"
                              isDisabled={pending}
                              size="sm"
                              variant="danger"
                              onPress={() => remove(draft.id)}
                            >
                              Confirm
                            </Button>
                            <Button
                              className="h-7 px-2 text-[12px]"
                              isDisabled={pending}
                              size="sm"
                              variant="ghost"
                              onPress={() => setConfirmDeleteId(null)}
                            >
                              Cancel
                            </Button>
                          </div>
                        ) : (
                          <Button
                            isIconOnly
                            aria-label={`Delete ${draft.title}`}
                            className="h-7 w-7 min-w-0 text-muted hover:bg-danger-soft hover:text-danger-soft-foreground"
                            isDisabled={pending}
                            size="sm"
                            variant="ghost"
                            onPress={() => setConfirmDeleteId(draft.id)}
                          >
                            <TrashIcon className="size-3.5" />
                          </Button>
                        )}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
