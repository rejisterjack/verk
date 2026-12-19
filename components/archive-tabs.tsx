"use client";

import NextLink from "next/link";

import {
  ARCHIVE_VIEW_LABELS,
  ARCHIVE_VIEWS,
  archiveHref,
  type ArchiveView,
} from "@/lib/archives";

/**
 * Archived / Recently deleted, inside the team's archives. They navigate (the view lives in
 * the URL), so they are links marked with aria-current rather than tabs with panels. The
 * page says which view is current; it read it from the same URL.
 */
export function ArchiveTabs({
  current,
  planning = true,
  teamSlug,
}: {
  current: ArchiveView;
  planning?: boolean;
  teamSlug: string;
}) {
  return (
    <nav
      aria-label="Archive views"
      className="flex min-w-0 flex-wrap items-center gap-0.5 rounded-md border border-separator bg-surface p-0.5"
    >
      {ARCHIVE_VIEWS.filter(
        (view) => planning || view === "archived" || view === "deleted",
      ).map((view) => {
        const active = view === current;

        return (
          <NextLink
            key={view}
            aria-current={active ? "page" : undefined}
            className={`inline-flex h-6 items-center rounded-md px-2.5 text-[12px] font-medium transition-colors ${
              active
                ? "bg-default text-foreground shadow-sm"
                : "text-muted hover:bg-default/50 hover:text-foreground"
            }`}
            href={archiveHref(teamSlug, view)}
          >
            {ARCHIVE_VIEW_LABELS[view]}
          </NextLink>
        );
      })}
    </nav>
  );
}
