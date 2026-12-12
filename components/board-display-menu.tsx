"use client";

import {
  AdjustmentsHorizontalIcon,
  CheckIcon,
} from "@heroicons/react/24/outline";
import {
  Button,
  Popover,
  PopoverContent,
  PopoverDialog,
  Switch,
} from "@heroui/react";
import clsx from "clsx";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";

import {
  BOARD_GROUP_OPTIONS,
  BOARD_SORT_OPTIONS,
  type BoardGroupBy,
  type BoardSortBy,
} from "@/lib/board-columns";
import {
  type BoardCardFields,
  DEFAULT_BOARD_PREFS,
  useBoardPrefs,
} from "@/lib/board-prefs";

const GROUP_LABELS: Record<BoardGroupBy, string> = {
  status: "Status",
  priority: "Priority",
  assignee: "Assignee",
  project: "Project",
};

const SORT_LABELS: Record<BoardSortBy, string> = {
  manual: "Manual",
  priority: "Priority",
  newest: "Newest",
  oldest: "Oldest",
  title: "Title A–Z",
};

const FIELD_ITEMS: { key: keyof BoardCardFields; label: string }[] = [
  { key: "priority", label: "Priority" },
  { key: "labels", label: "Labels" },
  { key: "assignee", label: "Assignee" },
  { key: "estimate", label: "Estimate" },
  { key: "dueDate", label: "Due date" },
  { key: "counts", label: "Sub-issues & comments" },
  { key: "project", label: "Project tag" },
  { key: "sla", label: "SLA breach" },
];

/** Display configuration popover for the Board view: grouping, sorting, empty columns, and card fields. */
export function BoardDisplayMenu({
  teamId,
  groupBy,
  sortBy,
}: {
  teamId: string;
  groupBy: BoardGroupBy;
  sortBy: BoardSortBy;
}) {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { prefs, update } = useBoardPrefs(teamId);

  function setParam(name: "group" | "boardSort", value: string) {
    const next = new URLSearchParams(searchParams.toString());
    const isDefault =
      (name === "group" && value === "status") ||
      (name === "boardSort" && value === "manual");

    if (isDefault) next.delete(name);
    else next.set(name, value);
    const qs = next.toString();

    router.replace(`${pathname}${qs ? `?${qs}` : ""}`);
  }

  return (
    <Popover isOpen={open} onOpenChange={setOpen}>
      <Button
        aria-label="Board display options"
        className={clsx(
          "h-7 gap-1.5 rounded-md px-2.5 text-[12px] font-medium",
          groupBy !== "status" || sortBy !== "manual"
            ? "border-accent/40 bg-accent-soft text-accent-soft-foreground"
            : "text-muted hover:text-foreground",
        )}
        size="sm"
        variant="outline"
      >
        <AdjustmentsHorizontalIcon className="size-3.5" />
        <span>Display</span>
      </Button>
      <PopoverContent
        className="w-72 max-w-[calc(100vw-2rem)]"
        placement="bottom end"
      >
        <PopoverDialog className="p-0">
          <div className="flex flex-col gap-3 p-3 text-[12px]">
            <div>
              <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted">
                Group columns by
              </p>
              <div className="grid grid-cols-2 gap-1">
                {BOARD_GROUP_OPTIONS.map((opt) => {
                  const active = groupBy === opt;

                  return (
                    <button
                      key={opt}
                      className={clsx(
                        "flex items-center justify-between rounded-md border px-2 py-1 text-left transition-colors",
                        active
                          ? "border-accent/50 bg-accent-soft font-medium text-accent-soft-foreground"
                          : "border-separator/70 text-foreground hover:bg-default",
                      )}
                      type="button"
                      onClick={() => setParam("group", opt)}
                    >
                      <span>{GROUP_LABELS[opt]}</span>
                      {active ? <CheckIcon className="size-3.5" /> : null}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="border-t border-separator/70 pt-2.5">
              <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted">
                Sort cards by
              </p>
              <div className="flex flex-wrap gap-1">
                {BOARD_SORT_OPTIONS.map((opt) => {
                  const active = sortBy === opt;

                  return (
                    <button
                      key={opt}
                      className={clsx(
                        "rounded-md border px-2 py-1 transition-colors",
                        active
                          ? "border-accent/50 bg-accent-soft font-medium text-accent-soft-foreground"
                          : "border-separator/70 text-muted hover:bg-default hover:text-foreground",
                      )}
                      type="button"
                      onClick={() => setParam("boardSort", opt)}
                    >
                      {SORT_LABELS[opt]}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center justify-between border-t border-separator/70 pt-2.5">
              <span className="font-medium text-foreground">
                Show empty columns
              </span>
              <Switch
                aria-label="Show empty columns"
                isSelected={prefs.showEmptyColumns}
                size="sm"
                onChange={(checked) =>
                  update((curr) => ({ ...curr, showEmptyColumns: checked }))
                }
              >
                <Switch.Control>
                  <Switch.Thumb />
                </Switch.Control>
              </Switch>
            </div>

            <div className="border-t border-separator/70 pt-2.5">
              <div className="mb-1.5 flex items-center justify-between">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">
                  Card properties
                </p>
                <button
                  className="text-[11px] text-muted hover:text-accent"
                  type="button"
                  onClick={() =>
                    update((curr) => ({
                      ...curr,
                      fields: { ...DEFAULT_BOARD_PREFS.fields },
                      collapsedColumns: [],
                      showEmptyColumns: true,
                    }))
                  }
                >
                  Reset
                </button>
              </div>
              <div className="flex flex-wrap gap-1">
                {FIELD_ITEMS.map(({ key, label }) => {
                  const enabled = prefs.fields[key];

                  return (
                    <button
                      key={key}
                      aria-pressed={enabled}
                      className={clsx(
                        "rounded-full border px-2 py-0.5 text-[11px] transition-colors",
                        enabled
                          ? "border-accent/40 bg-accent-soft font-medium text-accent-soft-foreground"
                          : "border-separator/70 text-muted hover:bg-default hover:text-foreground",
                      )}
                      type="button"
                      onClick={() =>
                        update((curr) => ({
                          ...curr,
                          fields: {
                            ...curr.fields,
                            [key]: !curr.fields[key],
                          },
                        }))
                      }
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </PopoverDialog>
      </PopoverContent>
    </Popover>
  );
}
