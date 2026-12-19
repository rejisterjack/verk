"use client";
import type { workspaceInbox, updateInbox } from "@/lib/services/notifications";

import { useState, useTransition } from "react";
import NextLink from "next/link";
import { useRouter } from "next/navigation";

import { issueKeyFor } from "@/lib/team-key";
import {
  getLocalIssue,
  hydrateIssuesFromServer,
  updateIssueLocal,
  type ServerIssue,
} from "@/lib/offline/issue-repository";
import { flushOutbox } from "@/lib/offline/sync-engine";

type Item = Awaited<ReturnType<typeof workspaceInbox>>["items"][number];
type Operation = Exclude<Parameters<typeof updateInbox>[3], "all">;
const buttons =
  "rounded-md px-2 py-1 text-xs text-muted hover:bg-default hover:text-foreground disabled:opacity-50";
const labels = {
  REMINDER: "Reminder",
  ASSIGNED: "Assigned",
  MENTIONED: "Mention",
  COMMENTED: "Comment",
  SUBSCRIBED: "Subscription",
  STATUS_CHANGED: "Status",
};
const formatter = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});

export function InboxFeed({
  items,
  snoozed,
  archived,
  change,
}: {
  items: Item[];
  snoozed: boolean;
  archived: boolean;
  change: (ids: string[], op: Operation, until?: Date) => Promise<void>;
}) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [feedback, setFeedback] = useState("");
  const groups = new Map<string, Item[]>();

  for (const item of items) {
    const key = item.issueId ?? item.id;
    const list = groups.get(key) ?? [];

    list.push(item);
    groups.set(key, list);
  }
  function apply(group: Item[], op: Operation, until?: Date) {
    if (busy) return;
    setFeedback("");
    start(async () => {
      try {
        await change(
          group.map((n) => n.id),
          op,
          until,
        );
      } catch {
        setFeedback("This notification could not be updated. Please refresh.");
      }
    });
  }
  function priority(item: Item, value: string) {
    const { issue, teamId } = item;

    if (!item.editable || !issue || busy || value === issue.priority) return;
    start(async () => {
      try {
        const response = await fetch(
          "/api/teams/" + teamId + "/issues/" + issue.id,
          { cache: "no-store" },
        );

        if (!response.ok) throw new Error();
        const current = (await response.json()) as ServerIssue;

        if (current.revision !== issue.revision) {
          setFeedback("The issue has changed. Check its latest priority.");
          router.refresh();

          return;
        }
        const local = await getLocalIssue(teamId, issue.id);

        if (local && local.syncStatus !== "synced") {
          setFeedback("Resolve pending changes on the issue first.");

          return;
        }
        await hydrateIssuesFromServer(teamId, [current]);
        if (!(await updateIssueLocal(teamId, issue.id, { priority: value })))
          throw new Error();
        await flushOutbox();
        const saved = await getLocalIssue(teamId, issue.id);

        setFeedback(
          saved?.syncStatus === "synced"
            ? "Priority saved."
            : saved?.syncStatus === "conflict"
              ? "Resolve the conflict on the issue."
              : "Priority queued for sync.",
        );
        router.refresh();
      } catch {
        setFeedback(
          "Could not change priority here. Open the issue to check its status.",
        );
      }
    });
  }

  return (
    <>
      <p className="mb-2 text-xs text-muted" role="status">
        {feedback ||
          "Focus a notification to use J and K to move, Enter to open, R to toggle read, or H to snooze for an hour."}
      </p>
      <ul
        aria-busy={busy}
        aria-label="Inbox notifications"
        className="divide-y divide-separator overflow-hidden rounded-xl border border-separator bg-overlay shadow-sm"
      >
        {Array.from(groups.values()).map((group) => {
          const n = group[0]!,
            issue = n.issue,
            unread = group.some((i) => !i.readAt);
          const href = issue
            ? "/t/" + n.team.slug + "/issues/" + issue.number
            : n.planningPath&&/^\/(projects|initiatives)\/[\w-]+(?:#updates|\/updates)$/.test(n.planningPath)?"/t/"+n.team.slug+n.planningPath:null;
          const toggle = () => apply(group, unread ? "read" : "unread");
          const hour = () =>
            apply(group, "snooze", new Date(Date.now() + 3600000));

          return (
            <li
              key={n.id}
              className={
                "space-y-2 border-l-2 px-4 py-3 text-sm " +
                (unread
                  ? "border-l-accent bg-accent/5"
                  : "border-l-transparent")
              }
            >
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                <span>{n.team.name}</span>
                {issue && <span>{issueKeyFor(n.team, issue.number)}</span>}
                <span>{labels[n.type]}</span>
                {unread && <span className="text-accent">Unread</span>}
                <time suppressHydrationWarning className="ml-auto">
                  {snoozed && n.snoozedUntil
                    ? "Returns " + formatter.format(n.snoozedUntil)
                    : formatter.format(n.createdAt)}
                </time>
              </div>
              {href ? (
                <NextLink
                  data-inbox-link
                  className="block font-medium hover:text-accent"
                  href={href}
                  onKeyDown={(e) => {
                    if (e.metaKey || e.ctrlKey || e.altKey) return;
                    const key = e.key.toLowerCase();

                    if (!["j", "k", "r", "h"].includes(key)) return;
                    e.preventDefault();
                    e.stopPropagation();
                    if (key === "r") toggle();
                    else if (key === "h") hour();
                    else {
                      const links = Array.from(
                        e.currentTarget
                          .closest("ul")!
                          .querySelectorAll<HTMLAnchorElement>(
                            "[data-inbox-link]",
                          ),
                      );

                      links[
                        links.indexOf(e.currentTarget) + (key === "j" ? 1 : -1)
                      ]?.focus();
                    }
                  }}
                >
                  {n.title}
                </NextLink>
              ) : (
                <p className="font-medium">{n.title}</p>
              )}
              {n.body && (
                <p className="whitespace-pre-wrap break-words text-xs text-muted">
                  {n.body}
                </p>
              )}
              {group.length > 1 && (
                <details className="text-xs text-muted">
                  <summary className="cursor-pointer">
                    {group.length - 1} earlier updates on this page
                  </summary>
                  {group.slice(1).map((row) => (
                    <div
                      key={row.id}
                      className="mt-2 border-l border-separator pl-3"
                    >
                      <time suppressHydrationWarning>
                        {formatter.format(row.createdAt)}
                      </time>{" "}
                      · {row.title}
                      <p>{row.body}</p>
                    </div>
                  ))}
                </details>
              )}
              <div className="flex flex-wrap items-center gap-1">
                <button
                  className={buttons}
                  disabled={busy}
                  type="button"
                  onClick={toggle}
                >
                  {unread ? "Mark read" : "Mark unread"}
                </button>
                {snoozed ? (
                  <button
                    className={buttons}
                    disabled={busy}
                    type="button"
                    onClick={() => apply(group, "wake")}
                  >
                    Unsnooze
                  </button>
                ) : (
                  <>
                    <button
                      className={buttons}
                      disabled={busy}
                      type="button"
                      onClick={hour}
                    >
                      Snooze 1h
                    </button>
                    <button
                      className={buttons}
                      disabled={busy}
                      type="button"
                      onClick={() => {
                        const d = new Date();

                        d.setDate(d.getDate() + 1);
                        d.setHours(9, 0, 0, 0);
                        apply(group, "snooze", d);
                      }}
                    >
                      Tomorrow 9 AM
                    </button>
                  </>
                )}
                {issue && n.editable && (
                  <select
                    key={issue.revision}
                    aria-label={"Priority for " + issue.title}
                    className={buttons + " bg-surface"}
                    disabled={busy}
                    value={issue.priority}
                    onChange={(e) => priority(n, e.target.value)}
                  >
                    <option value="NONE">No priority</option>
                    <option value="URGENT">Urgent</option>
                    <option value="HIGH">High</option>
                    <option value="MEDIUM">Medium</option>
                    <option value="LOW">Low</option>
                  </select>
                )}
                <button
                  className={buttons + " ml-auto"}
                  disabled={busy}
                  type="button"
                  onClick={() =>
                    apply(group, archived ? "unarchive" : "archive")
                  }
                >
                  {archived ? "Unarchive" : "Archive"}
                  {group.length > 1 ? " (" + group.length + ")" : ""}
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}
