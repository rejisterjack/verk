"use client";

import NextLink from "next/link";
import { useSearchParams } from "next/navigation";

import {
  ISSUE_TAB_LABELS,
  ISSUE_TABS,
  type IssueTab,
  parseIssueTab,
} from "@/lib/issue-tabs";

/**
 * All issues / Active / Backlog. They navigate (the tab lives in the URL and keeps every other
 * filter), so they are links marked with aria-current rather than tabs with panels.
 */
export function IssuesTabs({ teamSlug }: { teamSlug: string }) {
  const searchParams = useSearchParams();
  const current = parseIssueTab(searchParams.get("tab"));

  function hrefFor(tab: IssueTab) {
    const next = new URLSearchParams(searchParams.toString());

    if (tab === "all") next.delete("tab");
    else next.set("tab", tab);
    // A status picked by hand would fight the tab, so a tab change starts from the tab alone.
    next.delete("status");
    const query = next.toString();

    return `/t/${teamSlug}/issues${query ? `?${query}` : ""}`;
  }

  return (
    <nav
      aria-label="Issue views"
      className="flex shrink-0 items-center gap-0.5 rounded-md border border-separator bg-surface p-0.5"
    >
      {ISSUE_TABS.map((tab) => {
        const active = tab === current;

        return (
          <NextLink
            key={tab}
            aria-current={active ? "page" : undefined}
            className={`inline-flex h-6 items-center rounded px-2.5 text-[12px] font-medium transition-colors ${
              active
                ? "bg-default text-foreground shadow-sm"
                : "text-muted hover:bg-default/50 hover:text-foreground"
            }`}
            href={hrefFor(tab)}
          >
            {ISSUE_TAB_LABELS[tab]}
          </NextLink>
        );
      })}
    </nav>
  );
}
