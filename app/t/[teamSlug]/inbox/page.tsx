import {
  FolderIcon,
  InboxIcon,
  QueueListIcon,
} from "@heroicons/react/24/outline";
import { revalidatePath } from "next/cache";
import NextLink from "next/link";
import { notFound } from "next/navigation";

import { EmptyState } from "@/components/empty-state";
import { InboxFeed } from "@/components/inbox-feed";
import { ViewToolbar } from "@/components/page-header";
import { requireTeamBySlug } from "@/lib/rbac";
import { serverTranslator } from "@/lib/server-locale";
import { workspaceInbox, updateInbox } from "@/lib/services/notifications";
import { planningPulse } from "@/lib/services/planning-pulse";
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
  ["standard", "Standard"],
  ["snoozed", "Snoozed"],
  ["archived", "Archived"],
  ["team", "This team"],
  ["pulse", "Pulse"],
  ["following", "Following"],
  ["weekly", "Weekly recap"],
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
  const following = view === "following" || view === "weekly";
  const showPulse = view === "pulse" || following;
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
      grouped:true,
      unread: unreadOnly,
      page,
      teamId: view === "team" ? team.id : undefined,
    }),
    following ? planningPulse(team.id,user.id,view === "weekly",page) :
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
        className="flex flex-wrap items-center gap-1 border-b border-separator/70 px-4 py-1.5 text-[12px]"
      >
        {sections.map(([key, label]) => (
          <NextLink
            key={key}
            aria-current={key === view ? "page" : undefined}
            className={
              "inline-flex h-7 items-center rounded-full border px-2.5 text-[12px] font-medium transition-colors " +
              (key === view
                ? "border-separator bg-default text-foreground shadow-sm"
                : "border-separator/70 text-muted hover:bg-default/60 hover:text-foreground")
            }
            href={link(key)}
          >
            {label}
          </NextLink>
        ))}
        {!showPulse && (
          <NextLink
            className={
              "ml-auto inline-flex h-7 items-center rounded-full border px-2.5 text-[12px] font-medium transition-colors " +
              (unreadOnly
                ? "border-separator bg-default text-foreground shadow-sm"
                : "border-separator/70 text-muted hover:bg-default/60 hover:text-foreground")
            }
            href={link(view, !unreadOnly)}
          >
            {unreadOnly ? "Show all" : "Unread only"}
          </NextLink>
        )}
      </nav>
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div className="verk-scroll-thin min-h-0 w-full flex-1 overflow-y-auto px-4 py-4 lg:max-w-md lg:border-r lg:border-separator/70">
          {showPulse ? (
            pulse.length === 0 ? (
              <div className="rounded-lg border border-separator/80 bg-overlay">
                <EmptyState
                  description={following ? "Follow a project or initiative to receive its updates here." : "Issue edits, comments, and project health updates from teammates will appear here."}
                  title={following ? "No updates for this period" : "No recent team activity"}
                />
              </div>
            ) : (
              <section className="overflow-hidden rounded-lg border border-separator/80 bg-background">
                <div className="flex items-center justify-between border-b border-separator/70 bg-surface/50 px-3 py-1.5">
                  <h2 className="text-[11px] font-medium text-muted">
                    {view === "weekly" ? "Last seven days" : following ? "Following" : "Team pulse"}
                  </h2>
                  <span className="text-[11px] tabular-nums text-muted">
                    Latest
                  </span>
                </div>
                <ul className="divide-y divide-separator/60">
                  {pulse.slice(0,20).map((item) => {
                    const href =
                      item.kind === "planning" ? "/t/"+teamSlug+item.href :
                      item.kind === "issue"
                        ? `/t/${teamSlug}/issues/${item.href}`
                        : `/t/${teamSlug}/projects/${item.href}`;

                    return (
                      <li key={item.id}>
                        <NextLink
                          className="group flex items-center gap-3 px-3 py-2.5 text-[13px] transition-colors hover:bg-default/50"
                          href={href}
                        >
                          <span className="flex size-7 shrink-0 items-center justify-center rounded-md border border-separator bg-surface text-muted transition-colors group-hover:text-foreground">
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
                            {item.kind === "planning" && <>
                              <p className="mt-1 line-clamp-4 whitespace-pre-wrap break-words text-xs">{item.body}</p>
                              {!!item.changes.length && <p className="mt-1 text-xs text-muted">{item.changes.join(", ")}</p>}
                            </>}
                          </div>
                          <span className="shrink-0 text-[11px] tabular-nums text-muted">
                            {DATE_TIME.format(item.at)}
                          </span>
                        </NextLink>
                      </li>
                    );
                  })}
                </ul>
                {following && (page>0 || pulse.length>20) && <nav className="flex justify-between p-3 text-xs text-accent">
                  {page>0 && <NextLink href={link(view,false,page-1)}>Newer</NextLink>}
                  {pulse.length>20 && <NextLink href={link(view,false,page+1)}>Older</NextLink>}
                </nav>}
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
            <div className="py-12 text-center">
              <p className="text-[13px] font-medium text-foreground">
                {unreadOnly ? "No unread notifications" : "No notifications"}
              </p>
              <p className="mt-1 text-[12px] text-muted">
                There are no updates matching this view.
              </p>
            </div>
          )}
          {!showPulse && (page > 0 || more) && (
            <nav
              aria-label="Notification pages"
              className="flex gap-4 py-4 text-[12px] text-accent"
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
        {/* Linear-style right reading pane */}
        <div className="hidden min-h-0 flex-1 items-center justify-center bg-background p-8 lg:flex">
          <div className="flex flex-col items-center gap-3 text-center text-muted">
            <InboxIcon aria-hidden className="size-10 opacity-40" />
            <p className="text-[13px]">
              {items.length
                ? "Select a notification to open it"
                : "No notification selected"}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
