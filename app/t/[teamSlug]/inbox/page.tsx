import { FolderIcon, QueueListIcon } from "@heroicons/react/24/outline";
import { revalidatePath } from "next/cache";
import NextLink from "next/link";
import { notFound } from "next/navigation";

import { EmptyState } from "@/components/empty-state";
import { InboxFeed } from "@/components/inbox-feed";
import { ViewToolbar } from "@/components/page-header";
import { requireTeamBySlug } from "@/lib/rbac";
import { serverTranslator } from "@/lib/server-locale";
import { workspaceInbox, updateInbox } from "@/lib/services/notifications";
import { listPulse } from "@/lib/services/surface";

const DATE_TIME = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "UTC",
});
const sections = [
  ["all", "Inbox"],
  ["priority", "Priority"],
  ["snoozed", "Snoozed"],
  ["archived", "Archived"],
  ["team", "This team"],
  ["pulse", "Pulse"],
] as const;

export default async function InboxPage({
  params,
  searchParams,
}: {
  params: Promise<{ teamSlug: string }>;
  searchParams: Promise<{ view?: string; filter?: string; page?: string }>;
}) {
  const { teamSlug } = await params;
  const query = await searchParams;
  const view = sections.find(([key]) => key === query.view)?.[0] ?? "all";
  const showPulse = view === "pulse";
  const unreadOnly = query.filter === "unread" && !showPulse;
  const page = Math.max(
    0,
    Math.min(100000, Math.floor(Number(query.page) || 0)),
  );
  const { team, user } = await requireTeamBySlug(teamSlug).catch(() =>
    notFound(),
  );
  const inboxPath = "/t/" + teamSlug + "/inbox";
  const t = await serverTranslator();
  const [{ items, unread, more }, pulse] = await Promise.all([
    workspaceInbox(user.id, team.workspaceId, {
      view,
      unread: unreadOnly,
      page,
      teamId: view === "team" ? team.id : undefined,
    }),
    showPulse ? listPulse(team.id, user.id) : Promise.resolve([]),
  ]);

  async function change(
    ids: string[],
    op: Parameters<typeof updateInbox>[3],
    until?: Date,
  ) {
    "use server";
    const current = await requireTeamBySlug(teamSlug);

    await updateInbox(
      current.user.id,
      current.team.workspaceId,
      ids,
      op,
      until,
    );
    revalidatePath("/t/" + teamSlug, "layout");
  }
  async function markAll() {
    "use server";
    await change([], "all");
  }
  const link = (key: string, only = unreadOnly, p = 0) =>
    inboxPath +
    "?view=" +
    key +
    (only ? "&filter=unread" : "") +
    (p ? "&page=" + p : "");

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      <ViewToolbar
        actions={
          <>
            <NextLink
              className="px-2 text-xs text-muted hover:text-foreground"
              href={"/t/" + teamSlug + "/settings/notifications"}
            >
              Preferences
            </NextLink>
            <form action={markAll}>
              <button
                className="rounded-md border border-separator bg-surface px-2 py-1 text-xs disabled:opacity-50"
                disabled={!unread}
                type="submit"
              >
                Mark workspace read
              </button>
            </form>
          </>
        }
        description={
          view === "priority"
            ? "Assignments, mentions and personal reminders"
            : unread + " unread across this workspace"
        }
        title={t("inbox.title")}
      />
      <nav
        aria-label="Inbox sections"
        className="flex flex-wrap items-center gap-1 border-b border-separator px-4 py-2 text-xs"
      >
        {sections.map(([key, label]) => (
          <NextLink
            key={key}
            aria-current={key === view ? "page" : undefined}
            className={
              "rounded-md px-2 py-1 hover:bg-default " +
              (key === view ? "bg-default font-medium" : "text-muted")
            }
            href={link(key)}
          >
            {label}
          </NextLink>
        ))}
        {!showPulse && (
          <NextLink
            className="ml-auto rounded-md border border-separator px-2 py-1"
            href={link(view, !unreadOnly)}
          >
            {unreadOnly ? "Show all" : "Unread only"}
          </NextLink>
        )}
      </nav>
      <div className="verk-scroll-thin min-h-0 flex-1 overflow-y-auto px-4 py-5 md:px-6">
        <div className="mx-auto w-full max-w-4xl">
          {showPulse ? (
            pulse.length === 0 ? (
              <div className="rounded-xl border border-separator bg-overlay shadow-sm">
                <EmptyState
                  description="Issue edits, comments, and project health updates from teammates will appear here."
                  title="No recent team activity"
                />
              </div>
            ) : (
              <section className="overflow-hidden rounded-xl border border-separator bg-overlay shadow-sm">
                <div className="flex items-center justify-between border-b border-separator bg-surface/60 px-4 py-2">
                  <h2 className="text-[12px] font-semibold uppercase tracking-wider text-muted">
                    Team Pulse
                  </h2>
                  <span className="text-[11px] tabular-nums text-muted">
                    Latest updates
                  </span>
                </div>
                <ul className="divide-y divide-separator">
                  {pulse.map((item) => {
                    const href =
                      item.kind === "issue"
                        ? `/t/${teamSlug}/issues/${item.href}`
                        : `/t/${teamSlug}/projects/${item.href}`;

                    return (
                      <li key={item.id}>
                        <NextLink
                          className="group flex items-center gap-3 px-4 py-3 text-[13px] transition-colors hover:bg-default/40"
                          href={href}
                        >
                          <span className="flex size-7 shrink-0 items-center justify-center rounded-md border border-separator bg-surface text-muted transition-colors group-hover:border-accent/40 group-hover:text-accent">
                            {item.kind === "issue" ? (
                              <QueueListIcon className="size-3.5" />
                            ) : (
                              <FolderIcon className="size-3.5" />
                            )}
                          </span>
                          <div className="min-w-0 flex-1">
                            <p
                              className="truncate font-medium text-foreground transition-colors group-hover:text-accent"
                              title={item.title}
                            >
                              {item.title}
                            </p>
                            <p
                              className="truncate text-[12px] text-muted"
                              title={item.detail}
                            >
                              {item.detail}
                            </p>
                          </div>
                          <span className="shrink-0 text-[11px] tabular-nums text-muted">
                            {DATE_TIME.format(item.at)}
                          </span>
                        </NextLink>
                      </li>
                    );
                  })}
                </ul>
              </section>
            )
          ) : items.length ? (
            <InboxFeed
              archived={view === "archived"}
              change={change}
              items={items}
              snoozed={view === "snoozed"}
            />
          ) : (
            <EmptyState
              description="There are no updates matching this view."
              title={
                unreadOnly ? "No unread notifications" : "No notifications"
              }
            />
          )}
          {!showPulse && (
            <nav
              aria-label="Notification pages"
              className="flex gap-4 py-4 text-sm text-accent"
            >
              {page > 0 && (
                <NextLink href={link(view, unreadOnly, page - 1)}>
                  Previous
                </NextLink>
              )}
              {more && (
                <NextLink href={link(view, unreadOnly, page + 1)}>
                  Next
                </NextLink>
              )}
            </nav>
          )}
        </div>
      </div>
    </div>
  );
}
