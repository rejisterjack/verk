/**
 * The team's archives hold two different things, and they must never be confused (G01):
 *
 * - **Archived** issues are work put out of sight. They stay, with their number and their
 *   history, until somebody deletes them.
 * - **Recently deleted** issues are gone from the team. They can be brought back for a limited
 *   time; after that only their tombstone remains.
 *
 * Which of the two a URL shows lives in `?archived=`, the way the issue tabs live in `?tab=`:
 * `true` is the archive, `deleted` is Recently deleted. So the view survives a reload, a
 * shared link and the back button.
 */

export const ARCHIVE_VIEWS = [
  "archived",
  "projects",
  "cycles",
  "deleted",
] as const;

export type ArchiveView = (typeof ARCHIVE_VIEWS)[number];

export const ARCHIVE_VIEW_LABELS: Record<ArchiveView, string> = {
  archived: "Archived",
  projects: "Projects",
  cycles: "Cycles",
  deleted: "Recently deleted",
};

/** The value `?archived=` carries for a view. */
export function archiveQueryParam(
  view: ArchiveView,
): "true" | Exclude<ArchiveView, "archived"> {
  return view === "archived" ? "true" : view;
}

export function archiveHref(teamSlug: string, view: ArchiveView): string {
  return `/t/${teamSlug}/issues?archived=${archiveQueryParam(view)}`;
}

/** The archive view a `?archived=` value names, or null when it names none. */
export function parseArchiveView(value: unknown): ArchiveView | null {
  // A repeated `?archived=a&archived=b` arrives as an array; only a single string names a view.
  if (value === "true") return "archived";
  if (value === "projects" || value === "cycles") return value;
  if (value === "deleted") return "deleted";

  return null;
}

/** A deleted issue as Recently deleted lists it: the shape of `GET …/issues/deleted`. */
export type RecentlyDeletedIssue = {
  id: string;
  number: number | null;
  title: string;
  /** The coarse status the issue had when it was deleted. */
  status: string | null;
  deletedAt: string;
  deletedById: string | null;
  deletedBy: { id: string; name: string | null } | null;
  /** Whole days left before the issue is gone for good. */
  daysLeft: number;
};

/** The coarse statuses in the words the interface uses for them. */
export const DELETED_STATUS_LABELS: Record<string, string> = {
  BACKLOG: "Backlog",
  TODO: "Todo",
  IN_PROGRESS: "In Progress",
  DONE: "Done",
  CANCELLED: "Canceled",
};

const DAY_MS = 24 * 60 * 60 * 1000;

function startOfUtcDay(date: Date): number {
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

/** "today", "yesterday" or "3 days ago": the day a deletion happened. */
export function deletedAgo(deletedAt: string | Date, now = new Date()): string {
  const then = new Date(deletedAt);
  const days = Math.floor((startOfUtcDay(now) - startOfUtcDay(then)) / DAY_MS);

  if (days <= 0) return "today";
  if (days === 1) return "yesterday";

  return `${days} days ago`;
}

/** How long an issue can still be restored, in a sentence. */
export function restoreWindow(daysLeft: number): string {
  if (daysLeft <= 0) return "Its recovery window has ended";

  return daysLeft === 1
    ? "1 day left to restore"
    : `${daysLeft} days left to restore`;
}

/** `TEAM-12`, or just the title's fallback when the number was not kept. */
export function issueIdentifier(
  teamKey: string | null | undefined,
  number: number | null,
): string | null {
  if (number == null || !teamKey) return null;

  return `${teamKey}-${number}`;
}
