"use client";

import {
  ChartBarIcon,
  QueueListIcon,
  TableCellsIcon,
  ViewColumnsIcon,
} from "@heroicons/react/24/outline";
import NextLink from "next/link";
import { useSearchParams } from "next/navigation";

function hrefWith(
  teamSlug: string,
  current: URLSearchParams,
  patch: Record<string, string | null>,
) {
  const next = new URLSearchParams(current.toString());

  for (const [key, value] of Object.entries(patch)) {
    if (value == null || value === "") next.delete(key);
    else next.set(key, value);
  }

  const query = next.toString();

  return `/t/${teamSlug}/issues${query ? `?${query}` : ""}`;
}

/**
 * List / Board layout switcher. These navigate (the layout lives in the URL), so they
 * are real links marked with aria-current — not tabs, which would promise tab panels
 * that do not exist on this page.
 */
export function IssuesLayoutToggle({
  teamSlug,
  mine,
  layout,
}: {
  teamSlug: string;
  mine: boolean;
  layout: "list" | "board" | "table" | "timeline";
}) {
  const searchParams = useSearchParams();

  const hrefs = {
    list: hrefWith(teamSlug, searchParams, {
      layout: null,
      group: null,
      boardSort: null,
      ...(mine ? { assignee: "me" } : {}),
    }),
    board: hrefWith(teamSlug, searchParams, {
      layout: "board",
      ...(mine ? { assignee: "me" } : {}),
    }),
    timeline: hrefWith(teamSlug, searchParams, {
      layout: "timeline",
      group: null,
      boardSort: null,
      ...(mine ? { assignee: "me" } : {}),
    }),
    table: hrefWith(teamSlug, searchParams, {
      layout: "table",
      group: null,
      boardSort: null,
      ...(mine ? { assignee: "me" } : {}),
    }),
  } as const;

  const linkClass = (active: boolean) =>
    `inline-flex h-6 items-center gap-1 rounded-md px-2 text-[12px] font-medium transition-colors ${
      active
        ? "bg-default text-foreground shadow-sm"
        : "text-muted hover:bg-default/60 hover:text-foreground"
    }`;

  return (
    <div
      aria-label="Layout"
      className="flex shrink-0 items-center gap-0.5 rounded-md border border-separator/80 bg-surface p-0.5"
      role="group"
    >
      <NextLink
        aria-current={layout === "list" ? "page" : undefined}
        className={linkClass(layout === "list")}
        href={hrefs.list}
        title="List view"
      >
        <QueueListIcon className="size-3.5" />
        <span className="hidden sm:inline">List</span>
      </NextLink>
      <NextLink
        aria-current={layout === "board" ? "page" : undefined}
        className={linkClass(layout === "board")}
        href={hrefs.board}
        title="Board view"
      >
        <ViewColumnsIcon className="size-3.5" />
        <span className="hidden sm:inline">Board</span>
      </NextLink>
      <NextLink
        aria-current={layout === "table" ? "page" : undefined}
        className={linkClass(layout === "table")}
        href={hrefs.table}
        title="Table view"
      >
        <TableCellsIcon className="size-3.5" />
        <span className="hidden xl:inline">Table</span>
      </NextLink>
      <NextLink
        aria-current={layout === "timeline" ? "page" : undefined}
        className={linkClass(layout === "timeline")}
        href={hrefs.timeline}
        title="Timeline view"
      >
        <ChartBarIcon className="size-3.5" />
        <span className="hidden xl:inline">Timeline</span>
      </NextLink>
    </div>
  );
}
