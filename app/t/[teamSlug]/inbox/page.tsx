import type { NotificationType } from "@/lib/generated/prisma/client";

import {
  ArrowPathIcon,
  AtSymbolIcon,
  BellIcon,
  ChatBubbleLeftIcon,
  CheckIcon,
  ClockIcon,
  FolderIcon,
  QueueListIcon,
  TrashIcon,
  UserIcon,
} from "@heroicons/react/24/outline";
import clsx from "clsx";
import { revalidatePath } from "next/cache";
import NextLink from "next/link";
import { notFound, redirect } from "next/navigation";

import { EmptyState } from "@/components/empty-state";
import { ViewToolbar } from "@/components/page-header";
import { SubmitButton as Button } from "@/components/submit-button";
import { auth } from "@/lib/auth";
import { requireTeamBySlug } from "@/lib/rbac";
import { serverTranslator } from "@/lib/server-locale";
import * as notifications from "@/lib/services/notifications";
import { listPulse } from "@/lib/services/surface";
import { issueKeyFor } from "@/lib/team-key";

const TYPE_META: Record<
  NotificationType,
  { label: string; icon: typeof BellIcon }
> = {
  ASSIGNED: { label: "Assigned", icon: UserIcon },
  COMMENTED: { label: "Comment", icon: ChatBubbleLeftIcon },
  STATUS_CHANGED: { label: "Status", icon: ArrowPathIcon },
  MENTIONED: { label: "Mentioned", icon: AtSymbolIcon },
  SUBSCRIBED: { label: "Subscribed", icon: BellIcon },
};

const DATE_TIME = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "UTC",
});

export default async function InboxPage({
  params,
  searchParams,
}: {
  params: Promise<{ teamSlug: string }>;
  searchParams: Promise<{ view?: string; filter?: string }>;
}) {
  const { teamSlug } = await params;
  const { view, filter } = await searchParams;
  const showPulse = view === "pulse";
  const unreadOnly = !showPulse && filter === "unread";
  let teamCtx: Awaited<ReturnType<typeof requireTeamBySlug>>;

  try {
    teamCtx = await requireTeamBySlug(teamSlug);
  } catch {
    notFound();
  }

  const session = await auth();

  if (!session?.user?.id) redirect("/login");

  const teamId = teamCtx.team.id;
  const userId = session.user.id;
  const [items, pulse] = await Promise.all([
    notifications.listInbox(userId, teamId),
    listPulse(teamId),
  ]);
  const unreadCount = items.filter((item) => !item.readAt).length;
  const displayed = unreadOnly ? items.filter((item) => !item.readAt) : items;

  const inboxPath = `/t/${teamSlug}/inbox`;
  const teamPath = `/t/${teamSlug}`;

  async function markAll() {
    "use server";
    const user = await auth();

    if (!user?.user?.id) return;
    await notifications.markAllRead(user.user.id, teamId);
    revalidatePath(inboxPath);
    revalidatePath(teamPath, "layout");
  }

  const t = await serverTranslator();

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      <ViewToolbar
        actions={
          <>
            <NextLink
              className="inline-flex h-7 items-center rounded-md border border-separator bg-surface px-2.5 text-[12px] font-medium text-foreground transition-colors hover:bg-default"
              href={`/t/${teamSlug}/settings/notifications`}
            >
              Preferences →
            </NextLink>
            <form action={markAll}>
              <Button
                className="h-7 text-[12px]"
                isDisabled={unreadCount === 0}
                size="sm"
                type="submit"
                variant="secondary"
              >
                <CheckIcon className="mr-1 size-3.5" />
                Mark all read
              </Button>
            </form>
          </>
        }
        description="Stay on top of assignments, mentions, comments, and team activity."
        title={t("inbox.title")}
        titleAdornment={
          unreadCount > 0 ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-accent/30 bg-accent-soft px-2 py-0.5 text-[11px] font-medium text-accent-soft-foreground">
              <span className="size-1.5 rounded-full bg-accent" />
              {unreadCount} unread
            </span>
          ) : (
            <span className="rounded-full border border-separator bg-surface px-2 py-0.5 text-[11px] font-medium text-muted">
              Caught up
            </span>
          )
        }
      />

      {/* Tabs & Unread Filter */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-separator bg-background/95 px-4 py-2 backdrop-blur-md">
        <nav aria-label="Inbox sections" className="flex items-center gap-1">
          <NextLink
            aria-current={!showPulse ? "page" : undefined}
            className={clsx(
              "inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[12px] font-medium transition-colors",
              !showPulse
                ? "bg-accent-soft text-accent-soft-foreground"
                : "text-muted hover:bg-default hover:text-foreground",
            )}
            href={`/t/${teamSlug}/inbox`}
          >
            <span>Notifications</span>
            <span
              className={clsx(
                "rounded-full px-1.5 py-px text-[11px] tabular-nums",
                !showPulse
                  ? "bg-accent-soft text-accent-soft-foreground"
                  : "bg-surface text-muted",
              )}
            >
              {items.length}
            </span>
          </NextLink>
          <NextLink
            aria-current={showPulse ? "page" : undefined}
            className={clsx(
              "inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[12px] font-medium transition-colors",
              showPulse
                ? "bg-accent-soft text-accent-soft-foreground"
                : "text-muted hover:bg-default hover:text-foreground",
            )}
            href={`/t/${teamSlug}/inbox?view=pulse`}
          >
            <span>Pulse</span>
            <span
              className={clsx(
                "rounded-full px-1.5 py-px text-[11px] tabular-nums",
                showPulse
                  ? "bg-accent-soft text-accent-soft-foreground"
                  : "bg-surface text-muted",
              )}
            >
              {pulse.length}
            </span>
          </NextLink>
        </nav>

        {!showPulse ? (
          <div className="flex items-center gap-1 rounded-md border border-separator bg-surface p-0.5 text-[12px]">
            <NextLink
              className={clsx(
                "rounded-md px-2 py-0.5 font-medium transition-colors",
                !unreadOnly
                  ? "bg-overlay text-foreground shadow-sm"
                  : "text-muted hover:text-foreground",
              )}
              href={`/t/${teamSlug}/inbox`}
            >
              All
            </NextLink>
            <NextLink
              className={clsx(
                "rounded-md px-2 py-0.5 font-medium transition-colors",
                unreadOnly
                  ? "bg-overlay text-foreground shadow-sm"
                  : "text-muted hover:text-foreground",
              )}
              href={`/t/${teamSlug}/inbox?filter=unread`}
            >
              Unread ({unreadCount})
            </NextLink>
          </div>
        ) : null}
      </div>

      {/* Scrollable Feed */}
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
          ) : displayed.length === 0 ? (
            <div className="rounded-xl border border-separator bg-overlay shadow-sm">
              <EmptyState
                action={
                  unreadOnly && items.length > 0 ? (
                    <NextLink
                      className="rounded-md border border-separator bg-surface px-3 py-1.5 text-[12px] font-medium text-foreground transition-colors hover:bg-default"
                      href={`/t/${teamSlug}/inbox`}
                    >
                      Show all notifications
                    </NextLink>
                  ) : (
                    <NextLink
                      className="rounded-md border border-separator bg-surface px-3 py-1.5 text-[12px] font-medium text-foreground transition-colors hover:bg-default"
                      href={`/t/${teamSlug}/inbox?view=pulse`}
                    >
                      View team Pulse →
                    </NextLink>
                  )
                }
                description={
                  unreadOnly && items.length > 0
                    ? "You have read every notification currently in your inbox."
                    : "Assignments, mentions, and updates on subscribed issues arrive here."
                }
                title={
                  unreadOnly && items.length > 0
                    ? "No unread notifications"
                    : "You're all caught up"
                }
              />
            </div>
          ) : (
            <ul className="overflow-hidden rounded-xl border border-separator bg-overlay shadow-sm divide-y divide-separator">
              {displayed.map((n) => {
                const issueHref = n.issue
                  ? `/t/${teamSlug}/issues/${n.issue.number}`
                  : null;
                const typeMeta = TYPE_META[n.type] ?? {
                  label: "Notice",
                  icon: BellIcon,
                };
                const TypeIcon = typeMeta.icon;
                const isUnread = !n.readAt;

                return (
                  <li
                    key={n.id}
                    className={clsx(
                      "group flex flex-wrap items-start gap-3 border-l-2 px-4 py-3 text-[13px] transition-colors sm:flex-nowrap",
                      isUnread
                        ? "border-l-accent bg-accent/[0.04] hover:bg-accent/[0.07]"
                        : "border-l-transparent opacity-80 hover:bg-default/40 hover:opacity-100",
                    )}
                  >
                    {/* Type Icon */}
                    <span
                      className={clsx(
                        "mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md border",
                        isUnread
                          ? "border-accent/30 bg-accent-soft text-accent-soft-foreground"
                          : "border-separator bg-surface text-muted",
                      )}
                    >
                      <TypeIcon className="size-3.5" />
                    </span>

                    {/* Body */}
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        {isUnread ? (
                          <span
                            aria-label="Unread"
                            className="size-1.5 shrink-0 rounded-full bg-accent"
                          />
                        ) : null}
                        {issueHref ? (
                          <NextLink
                            className="min-w-0 truncate font-medium text-foreground transition-colors hover:text-accent"
                            href={issueHref}
                          >
                            {n.title}
                          </NextLink>
                        ) : (
                          <p
                            className="min-w-0 truncate font-medium text-foreground"
                            title={n.title}
                          >
                            {n.title}
                          </p>
                        )}
                      </div>

                      {n.body ? (
                        <p className="line-clamp-2 text-[12px] leading-relaxed text-muted">
                          {n.body}
                        </p>
                      ) : null}

                      <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[11px] text-muted">
                        <span className="rounded-md border border-separator bg-surface px-1.5 py-px text-[11px] font-medium">
                          {typeMeta.label}
                        </span>
                        {n.issue ? (
                          <NextLink
                            className="font-mono text-[11px] text-muted hover:text-accent"
                            href={`/t/${teamSlug}/issues/${n.issue.number}`}
                          >
                            {issueKeyFor(teamCtx.team, n.issue.number)}
                          </NextLink>
                        ) : null}
                        <span className="tabular-nums">
                          · {DATE_TIME.format(n.createdAt)}
                        </span>
                      </div>
                    </div>

                    {/* Actions */}
                    <div className="flex shrink-0 flex-wrap items-center gap-1">
                      {isUnread ? (
                        <form
                          action={async () => {
                            "use server";
                            const user = await auth();

                            if (!user?.user?.id) return;
                            await notifications.markNotificationRead(
                              user.user.id,
                              n.id,
                            );
                            revalidatePath(inboxPath);
                            revalidatePath(teamPath, "layout");
                          }}
                        >
                          <Button size="sm" type="submit" variant="secondary">
                            <CheckIcon className="mr-1 size-3" />
                            Read
                          </Button>
                        </form>
                      ) : null}
                      <form
                        action={async () => {
                          "use server";
                          const user = await auth();

                          if (!user?.user?.id) return;
                          await notifications.snoozeNotification(
                            user.user.id,
                            n.id,
                            new Date(Date.now() + 60 * 60 * 1000),
                          );
                          revalidatePath(inboxPath);
                          revalidatePath(teamPath, "layout");
                        }}
                      >
                        <Button
                          aria-label={`Snooze ${n.title} for 1 hour`}
                          size="sm"
                          type="submit"
                          variant="ghost"
                        >
                          <ClockIcon className="mr-1 size-3" />
                          1h
                        </Button>
                      </form>
                      <form
                        action={async () => {
                          "use server";
                          const user = await auth();

                          if (!user?.user?.id) return;
                          const tomorrow = new Date();

                          tomorrow.setDate(tomorrow.getDate() + 1);
                          tomorrow.setHours(9, 0, 0, 0);
                          await notifications.snoozeNotification(
                            user.user.id,
                            n.id,
                            tomorrow,
                          );
                          revalidatePath(inboxPath);
                          revalidatePath(teamPath, "layout");
                        }}
                      >
                        <Button
                          aria-label={`Snooze ${n.title} until tomorrow 9 AM`}
                          size="sm"
                          type="submit"
                          variant="ghost"
                        >
                          Tomorrow
                        </Button>
                      </form>
                      <form
                        action={async () => {
                          "use server";
                          const user = await auth();

                          if (!user?.user?.id) return;
                          await notifications.deleteNotification(
                            user.user.id,
                            n.id,
                          );
                          revalidatePath(inboxPath);
                          revalidatePath(teamPath, "layout");
                        }}
                      >
                        <Button
                          isIconOnly
                          aria-label={`Dismiss notification: ${n.title}`}
                          className="h-7 w-7 min-w-0 text-muted hover:bg-danger-soft hover:text-danger-soft-foreground"
                          size="sm"
                          type="submit"
                          variant="ghost"
                        >
                          <TrashIcon className="size-3.5" />
                        </Button>
                      </form>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
