/**
 * The All / Active / Backlog tabs above the issue list (Linear's default views). The tab lives
 * in the URL as `?tab=active|backlog`; `all` is the default and leaves the URL clean. A tab
 * narrows the list by coarse status and combines with every other filter.
 */

export const ISSUE_TABS = ["all", "active", "backlog"] as const;

export type IssueTab = (typeof ISSUE_TABS)[number];

export const ISSUE_TAB_LABELS: Record<IssueTab, string> = {
  all: "All issues",
  active: "Active",
  backlog: "Backlog",
};

type TabStatus = "BACKLOG" | "TODO" | "IN_PROGRESS" | "DONE" | "CANCELLED";

/** Statuses a tab shows; `null` means no restriction. Active is work that is started or planned. */
const TAB_STATUSES: Record<IssueTab, readonly TabStatus[] | null> = {
  all: null,
  active: ["TODO", "IN_PROGRESS"],
  backlog: ["BACKLOG"],
};

export function parseIssueTab(value: unknown): IssueTab {
  // A repeated `?tab=a&tab=b` arrives as an array; only a single string names a tab.
  return typeof value === "string" &&
    (ISSUE_TABS as readonly string[]).includes(value)
    ? (value as IssueTab)
    : "all";
}

/** The status list for a tab, or `undefined` when the tab does not restrict by status. */
export function tabStatuses(tab: IssueTab): TabStatus[] | undefined {
  const statuses = TAB_STATUSES[tab];

  return statuses ? [...statuses] : undefined;
}

/**
 * The status filter to run: the tab's statuses, narrowed by an explicit `?status=` when both are
 * given (an explicit status outside the tab leaves nothing, which is the honest answer).
 */
export function statusForTab(
  tab: IssueTab,
  explicit: TabStatus | undefined,
): TabStatus | TabStatus[] | undefined {
  const fromTab = tabStatuses(tab);

  if (!fromTab) return explicit;
  if (!explicit) return fromTab;

  return fromTab.includes(explicit) ? explicit : [];
}
