import NextLink from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { PriorityIcon, StatusChip } from "@/components/status-chip";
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
  searchParams: Promise<{ page?: string }>;
}) {
  const { teamSlug, tab: segments } = await params;
  const tab = personalTab(segments?.[0]);
  const { team, user } = await requireTeamBySlug(teamSlug, "GUEST");
  const path = myIssuesPath(teamSlug, tab);
  const pref = "my-issues-" + team.workspaceId + "-" + user.id + "-" + tab;
  const options = new Set((await cookies()).get(pref)?.value.split(","));
  const page = Math.min(
    10000,
    Math.max(0, Math.floor(Number((await searchParams).page) || 0)),
  );
  const open = options.has("open"),
    unread = options.has("unread"),
    cards = options.has("cards");
  const { workspace, issues, more } = await myIssues(
    team.workspaceId,
    user.id,
    tab,
    { open, unread, page },
  );

  async function save(form: FormData) {
    "use server";
    const current = await requireTeamBySlug(teamSlug, "GUEST");

    if (
      current.user.id !== user.id ||
      current.team.workspaceId !== team.workspaceId
    )
      redirect(path);
    const value = ["open", "unread", "cards", "date"]
      .filter((k) => form.has(k))
      .join(",");

    (await cookies()).set(pref, value, {
      path: "/t",
      httpOnly: true,
      sameSite: "lax",
      maxAge: 31536000,
    });
    redirect(path);
  }

  return (
    <section className="space-y-4 p-4 text-sm md:p-6">
      <div>
        <p className="text-xs text-muted">{workspace}</p>
        <h1 className="text-lg font-semibold">My issues</h1>
      </div>
      <nav
        aria-label="My issues"
        className="flex flex-wrap gap-1 border-b border-separator pb-2"
      >
        {MY_TABS.map((key) => (
          <NextLink
            key={key}
            aria-current={key === tab ? "page" : undefined}
            className={`rounded-md px-3 py-1.5 capitalize hover:bg-default ${key === tab ? "bg-default font-medium" : "text-muted"}`}
            href={myIssuesPath(teamSlug, key)}
          >
            {key}
          </NextLink>
        ))}
      </nav>
      <form action={save} className="flex flex-wrap items-center gap-3 text-xs">
        {Object.entries({
          open: "Open only",
          unread: "Unread",
          cards: "Cards",
          date: "Show updated date",
        }).map(([name, label]) => (
          <label key={name} className="flex items-center gap-1.5">
            <input
              defaultChecked={options.has(name)}
              name={name}
              type="checkbox"
            />
            {label}
          </label>
        ))}
        <button
          className="rounded-md border border-separator bg-surface px-3 py-1 hover:bg-default"
          type="submit"
        >
          Apply
        </button>
      </form>
      {tab === "activity" && (
        <p className="text-xs text-muted">
          Issues you changed or commented on, sorted by last update.
        </p>
      )}
      {!issues.length && (
        <p className="py-10 text-center text-muted">
          No issues match this view.
        </p>
      )}
      <ul
        className={
          cards
            ? "grid gap-3 sm:grid-cols-2 lg:grid-cols-3"
            : "divide-y divide-separator"
        }
      >
        {issues.map((i) => (
          <li key={i.id}>
            <NextLink
              className={`flex gap-2 hover:bg-default ${cards ? "h-full flex-col rounded-lg border border-separator bg-surface p-3" : "flex-wrap items-center px-2 py-2.5"}`}
              href={issuePath(i.team.slug, i.number)}
            >
              <div className="flex items-center gap-2">
                <PriorityIcon priority={i.priority} />
                <span className="text-xs text-muted" title={i.team.name}>
                  {issueKeyFor(i.team, i.number)}
                </span>
              </div>
              <span className="min-w-0 flex-1 truncate">{i.title}</span>
              <div className="flex items-center gap-2">
                {i.workflowStatus ? (
                  <span className="text-xs">{i.workflowStatus.name}</span>
                ) : (
                  <StatusChip status={i.status} />
                )}
                {options.has("date") && (
                  <time
                    className="text-xs text-muted"
                    dateTime={i.updatedAt.toISOString()}
                  >
                    {i.updatedAt.toISOString().slice(0, 10)}
                  </time>
                )}
              </div>
            </NextLink>
          </li>
        ))}
      </ul>
      <nav aria-label="Issue pages" className="flex gap-4 text-accent">
        {page > 0 && (
          <NextLink href={path + "?page=" + (page - 1)}>Previous</NextLink>
        )}
        {more && <NextLink href={path + "?page=" + (page + 1)}>Next</NextLink>}
      </nav>
    </section>
  );
}
