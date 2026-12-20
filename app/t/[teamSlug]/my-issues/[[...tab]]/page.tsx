import NextLink from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { EmptyState } from "@/components/empty-state";
import { ViewToolbar } from "@/components/page-header";
import { PriorityIcon, StatusIcon } from "@/components/status-chip";
import {
  MY_TABS,
  personalTab,
  myIssuesPath,
  issuePath,
} from "@/lib/linear-urls";
import { requireTeamBySlug } from "@/lib/rbac";
import { myIssues } from "@/lib/services/my-issues";
import { issueKeyFor } from "@/lib/team-key";

export default async function PersonalIssues({
  params,
  searchParams,
}: {
  params: Promise<{ teamSlug: string; tab?: string[] }>;
  searchParams: Promise<{ page?: string; toggle?: string }>;
}) {
  const { teamSlug, tab: segments } = await params;
  const query = await searchParams;
  const tab = personalTab(segments?.[0]);
  const { team, user } = await requireTeamBySlug(teamSlug, "GUEST");
  const path = myIssuesPath(teamSlug, tab);
  const pref = "my-issues-" + team.workspaceId + "-" + user.id + "-" + tab;
  const options = new Set(
    (await cookies()).get(pref)?.value.split(",").filter(Boolean),
  );
  const page = Math.min(
    10000,
    Math.max(0, Math.floor(Number(query.page) || 0)),
  );

  const open = options.has("open"),
    unread = options.has("unread"),
    cards = options.has("cards"),
    showDate = options.has("date");
  const { workspace, issues, more } = await myIssues(
    team.workspaceId,
    user.id,
    tab,
    { open, unread, page },
  );

  async function toggleOption(key: "open" | "unread" | "cards" | "date") {
    "use server";
    const current = await requireTeamBySlug(teamSlug, "GUEST");

    if (
      current.user.id !== user.id ||
      current.team.workspaceId !== team.workspaceId
    ) {
      redirect(path);
    }
    const jar = await cookies();
    const next = new Set(jar.get(pref)?.value.split(",").filter(Boolean));

    if (next.has(key)) next.delete(key);
    else next.add(key);
    jar.set(pref, [...next].join(","), {
      path: "/t",
      httpOnly: true,
      sameSite: "lax",
      maxAge: 31536000,
    });
    redirect(path);
  }

  const toggleClass = (active: boolean) =>
    `inline-flex h-7 items-center rounded-full border px-2.5 text-[12px] font-medium transition-colors ${
      active
        ? "border-separator bg-default text-foreground shadow-sm"
        : "border-separator/70 text-muted hover:bg-default/60 hover:text-foreground"
    }`;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ViewToolbar
        description={
          tab === "activity"
            ? `${workspace} · Issues you changed or commented on, sorted by last update.`
            : workspace
        }
        filters={
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <nav
              aria-label="My issues"
              className="flex flex-wrap items-center gap-1"
            >
              {MY_TABS.map((key) => {
                const active = key === tab;

                return (
                  <NextLink
                    key={key}
                    aria-current={active ? "page" : undefined}
                    className={toggleClass(active) + " capitalize"}
                    href={myIssuesPath(teamSlug, key)}
                  >
                    {key}
                  </NextLink>
                );
              })}
            </nav>

            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ["open", "Open only", open],
                  ["unread", "Unread", unread],
                  ["date", "Dates", showDate],
                  ["cards", cards ? "Cards" : "List", cards],
                ] as const
              ).map(([key, label, active]) => (
                <form key={key} action={toggleOption.bind(null, key)}>
                  <button
                    aria-pressed={active}
                    className={toggleClass(active)}
                    type="submit"
                  >
                    {label}
                  </button>
                </form>
              ))}
            </div>
          </div>
        }
        title="My issues"
      />

      <div className="verk-scroll-thin min-h-0 flex-1 overflow-y-auto">
        {!issues.length ? (
          <div className="p-4">
            <EmptyState
              description={
                open || unread
                  ? "Try turning off one of the active filters above."
                  : "Issues assigned to, created by, or followed by you will appear here."
              }
              title="No issues match this view"
            />
          </div>
        ) : (
          <ul
            className={
              cards
                ? "grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-3"
                : "divide-y divide-separator/60 border-b border-separator/60"
            }
          >
            {issues.map((i) => (
              <li key={i.id}>
                <NextLink
                  className={
                    cards
                      ? "flex h-full flex-col gap-2 rounded-lg border border-separator/80 bg-overlay p-3 transition-colors hover:border-separator hover:bg-default/35"
                      : "flex h-[var(--row-h)] items-center gap-2.5 px-4 text-[13px] transition-colors hover:bg-default/55"
                  }
                  href={issuePath(i.team.slug, i.number)}
                >
                  <div className="flex shrink-0 items-center gap-2">
                    <PriorityIcon priority={i.priority} />
                    <span
                      className="w-16 truncate font-mono text-[12px] tabular-nums text-muted"
                      title={i.team.name}
                    >
                      {issueKeyFor(i.team, i.number)}
                    </span>
                    <StatusIcon status={i.status} />
                  </div>
                  <span className="min-w-0 flex-1 truncate font-medium text-foreground">
                    {i.title}
                  </span>
                  <div className="flex shrink-0 items-center gap-2 text-[12px] text-muted">
                    {i.workflowStatus ? (
                      <span className="hidden rounded-full border border-separator bg-background px-2 py-px text-[11px] sm:inline">
                        {i.workflowStatus.name}
                      </span>
                    ) : null}
                    {showDate ? (
                      <time
                        className="tabular-nums text-[11px] text-muted"
                        dateTime={i.updatedAt.toISOString()}
                      >
                        {i.updatedAt.toISOString().slice(0, 10)}
                      </time>
                    ) : null}
                  </div>
                </NextLink>
              </li>
            ))}
          </ul>
        )}
        {page > 0 || more ? (
          <nav
            aria-label="Issue pages"
            className="flex items-center gap-4 px-4 py-3 text-[12px] text-accent"
          >
            {page > 0 ? (
              <NextLink
                className="hover:underline"
                href={path + "?page=" + (page - 1)}
              >
                Previous
              </NextLink>
            ) : null}
            {more ? (
              <NextLink
                className="hover:underline"
                href={path + "?page=" + (page + 1)}
              >
                Next
              </NextLink>
            ) : null}
          </nav>
        ) : null}
      </div>
    </div>
  );
}
