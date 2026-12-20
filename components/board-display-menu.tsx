"use client";

import { Switch } from "@heroui/react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";

import {
  DisplayChoice,
  DisplayLayoutSwitch,
  DisplayPopover,
  DisplaySection,
  DisplayToggles,
} from "@/components/display-panel";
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
  manual: "Default order",
  priority: "Priority",
  newest: "Newest first",
  oldest: "Oldest first",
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

/**
 * Display configuration popover for the Board view: grouping, sorting, empty columns and card
 * fields. Built from the same pieces as the list's (`issues-display-menu.tsx`).
 */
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
    <DisplayPopover
      active={groupBy !== "status" || sortBy !== "manual"}
      ariaLabel="Board display options"
      open={open}
      onOpenChange={setOpen}
    >
      <DisplayLayoutSwitch current="board" />

      <DisplaySection title="Group columns by">
        <DisplayChoice
          options={BOARD_GROUP_OPTIONS.map((id) => ({
            id,
            label: GROUP_LABELS[id],
          }))}
          value={groupBy}
          onSelect={(id) => setParam("group", id)}
        />
      </DisplaySection>

      <DisplaySection title="Ordering">
        <DisplayChoice
          options={BOARD_SORT_OPTIONS.map((id) => ({
            id,
            label: SORT_LABELS[id],
          }))}
          value={sortBy}
          onSelect={(id) => setParam("boardSort", id)}
        />
      </DisplaySection>

      <div className="flex items-center justify-between border-t border-separator/70 pt-2.5">
        <span className="font-medium text-foreground">Show empty columns</span>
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

      <DisplaySection
        action={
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
        }
        title="Display properties"
      >
        <DisplayToggles
          items={FIELD_ITEMS.map(({ key, label }) => ({
            id: key,
            label,
            on: prefs.fields[key],
          }))}
          onToggle={(id) =>
            update((curr) => ({
              ...curr,
              fields: {
                ...curr.fields,
                [id]: !curr.fields[id as keyof BoardCardFields],
              },
            }))
          }
        />
      </DisplaySection>
    </DisplayPopover>
  );
}
