import NextLink from "next/link";
import { notFound, redirect } from "next/navigation";

import { EmptyState } from "@/components/empty-state";
import { KnowledgeHeader } from "@/components/knowledge-header";
import { KnowledgeSharingSettings } from "@/components/knowledge-sharing-settings";
import { createSpaceAction } from "@/lib/actions/knowledge";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { knowledgeWorkspaceEnabled } from "@/lib/feature-flags";
import {
  ownedKnowledgePages,
  recentlyViewedPages,
  favoriteKnowledgePages,
  recentKnowledgePages,
  reviewInboxPages,
  staleKnowledgePages,
} from "@/lib/services/knowledge-pages";
import { listKnowledgeSpaces } from "@/lib/services/knowledge-spaces";

type CardPage = {
  id: string;
  title: string;
  updatedAt: Date;
  lifecycle: string;
  space?: { id: string; name: string } | null;
};

function PageList({
  pages,
  workspaceSlug,
  emptyText,
}: {
  pages: CardPage[];
  workspaceSlug: string;
  emptyText: string;
}) {
  if (pages.length === 0) {
    return <p className="text-[12px] text-muted">{emptyText}</p>;
  }

  return (
    <ul className="divide-y divide-separator rounded-lg border border-separator bg-background text-[13px]">
      {pages.map((page) => (
        <li key={page.id}>
          <NextLink
            className="flex items-center justify-between gap-3 px-3.5 py-2 transition-colors hover:bg-default/50"
            href={`/w/${workspaceSlug}/knowledge/pages/${page.id}`}
          >
            <span className="flex min-w-0 items-center gap-2">
              <span
                className="truncate font-medium text-foreground"
                title={page.title}
              >
                {page.title}
              </span>
              <span className="shrink-0 rounded-full border border-separator bg-surface px-2 py-0.5 text-[11px] text-muted">
                {page.space?.name ?? "Space"}
              </span>
            </span>
            <span className="shrink-0 text-[12px] tabular-nums text-muted">
              {page.updatedAt.toISOString().slice(0, 10)}
            </span>
          </NextLink>
        </li>
      ))}
    </ul>
  );
}

export default async function KnowledgeHomePage({
  params,
}: {
  params: Promise<{ workspaceSlug: string }>;
}) {
  if (!knowledgeWorkspaceEnabled()) notFound();
  const { workspaceSlug } = await params;
  const session = await auth();

  if (!session?.user?.id) redirect("/login");

  const membership = await prisma.workspaceMember.findFirst({
    where: { userId: session.user.id, workspace: { slug: workspaceSlug } },
    include: {
      workspace: {
        select: {
          id: true,
          name: true,
          teams: { select: { id: true, name: true }, orderBy: { name: "asc" } },
        },
      },
    },
  });

  if (!membership) notFound();

  const workspace = membership.workspace;
  const principal = { type: "user" as const, userId: session.user.id };
  const [spaces, recent, owned, inbox, stale, viewed, favorites] =
    await Promise.all([
      listKnowledgeSpaces(workspace.id, principal),
      recentKnowledgePages(workspace.id, principal),
      ownedKnowledgePages(workspace.id, principal),
      reviewInboxPages(workspace.id, principal),
      staleKnowledgePages(workspace.id, principal),
      recentlyViewedPages(workspace.id, principal),
      favoriteKnowledgePages(workspace.id, principal.userId, principal),
    ]);
  const canAdmin = membership.role === "ADMIN" || membership.role === "OWNER";

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <KnowledgeHeader
        backHref={`/w/${workspaceSlug}`}
        backLabel={`← ${workspace.name}`}
        workspaceName={workspace.name}
        workspaceSlug={workspaceSlug}
      />
      <main className="mx-auto w-full max-w-5xl flex-1 space-y-6 px-4 py-6 md:px-6 md:py-8">
        <div className="flex flex-wrap items-end justify-between gap-3 border-b border-separator pb-4">
          <div>
            <h1 className="text-[18px] font-semibold tracking-tight text-foreground">
              Knowledge
            </h1>
            <p className="mt-0.5 text-[13px] text-muted">
              Spaces, pages, and decisions — written in Markdown, portable
              forever.
            </p>
          </div>
          <form
            action={`/w/${workspaceSlug}/knowledge/search`}
            className="flex w-full max-w-xs items-center gap-2"
          >
            <input
              aria-label="Search knowledge"
              className="h-8 min-w-0 flex-1 rounded-md border border-separator bg-background px-2.5 text-[13px] text-foreground"
              name="q"
              placeholder="Search pages…"
            />
            <button
              className="h-8 rounded-md border border-separator bg-surface px-3 text-[12px] font-medium text-foreground hover:bg-default"
              type="submit"
            >
              Search
            </button>
          </form>
        </div>
        <section className="space-y-4 rounded-xl border border-separator bg-overlay p-5 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-[14px] font-semibold text-foreground">
                Spaces
              </h2>
              <p className="text-[12px] text-muted">
                Each space holds its own page tree and access rules.
              </p>
            </div>
          </div>

          {canAdmin ? (
            <form
              action={createSpaceAction.bind(null, workspaceSlug)}
              className="grid gap-2 rounded-lg border border-separator bg-surface/50 p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]"
            >
              <input
                required
                aria-label="Space name"
                className="h-8 rounded-md border border-separator bg-background px-2.5 text-[13px] text-foreground"
                name="name"
                placeholder="New space name"
              />
              <select
                aria-label="Home team"
                className="h-8 rounded-md border border-separator bg-background px-2 text-[13px] text-foreground"
                defaultValue={workspace.teams[0]?.id ?? ""}
                name="teamId"
              >
                {workspace.teams.map((team) => (
                  <option key={team.id} value={team.id}>
                    {team.name}
                  </option>
                ))}
              </select>
              <button
                className="h-8 rounded-md bg-accent px-3 text-[12px] font-medium text-accent-foreground transition-colors hover:bg-accent/90"
                type="submit"
              >
                Create space
              </button>
            </form>
          ) : null}

          {spaces.length === 0 ? (
            <EmptyState
              description="Create the first space to start writing pages."
              title="No spaces yet"
            />
          ) : (
            <ul className="divide-y divide-separator rounded-lg border border-separator bg-background">
              {spaces.map((space) => (
                <li key={space.id}>
                  <NextLink
                    className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-[13px] transition-colors hover:bg-default/50"
                    href={`/w/${workspaceSlug}/knowledge/spaces/${space.id}`}
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span
                        className="truncate font-medium text-foreground"
                        title={space.name}
                      >
                        {space.name}
                      </span>
                      {space.visibility === "RESTRICTED" ? (
                        <span className="rounded-full border border-separator bg-surface px-2 py-0.5 text-[11px] text-muted">
                          Restricted
                        </span>
                      ) : null}
                    </div>
                    <span className="shrink-0 text-[12px] tabular-nums text-muted">
                      {space.documentCount}{" "}
                      {space.documentCount === 1 ? "page" : "pages"}
                    </span>
                  </NextLink>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="space-y-4 rounded-xl border border-separator bg-overlay p-5 shadow-sm">
          <div>
            <h2 className="text-[14px] font-semibold text-foreground">
              Recent pages
            </h2>
            <p className="text-[12px] text-muted">
              Latest edits across every space you can see.
            </p>
          </div>
          {recent.length === 0 ? (
            <p className="text-[13px] text-muted">
              No pages yet — open a space to create one.
            </p>
          ) : (
            <ul className="divide-y divide-separator rounded-lg border border-separator bg-background">
              {recent.map((page) => (
                <li key={page.id}>
                  <NextLink
                    className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-[13px] transition-colors hover:bg-default/50"
                    href={`/w/${workspaceSlug}/knowledge/pages/${page.id}`}
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span
                        className="truncate font-medium text-foreground"
                        title={page.title}
                      >
                        {page.title}
                      </span>
                      <span className="shrink-0 rounded-full border border-separator bg-surface px-2 py-0.5 text-[11px] text-muted">
                        {page.space?.name ?? "Space"}
                      </span>
                      {page.lifecycle === "DEPRECATED" ? (
                        <span className="shrink-0 rounded-full border border-warning/40 bg-warning-soft px-2 py-0.5 text-[11px] text-warning-soft-foreground">
                          Deprecated
                        </span>
                      ) : null}
                    </div>
                    <span className="shrink-0 text-[12px] tabular-nums text-muted">
                      {page.updatedAt.toISOString().slice(0, 10)}
                    </span>
                  </NextLink>
                </li>
              ))}
            </ul>
          )}
        </section>

        <div className="grid gap-6 md:grid-cols-2">
          <section className="space-y-3 rounded-xl border border-separator bg-overlay p-5 shadow-sm">
            <h2 className="text-[14px] font-semibold text-foreground">
              Review inbox
            </h2>
            <p className="text-[12px] text-muted">
              Pages waiting for your review decision.
            </p>
            {inbox.length === 0 ? (
              <p className="text-[12px] text-muted">
                No reviews are waiting on you.
              </p>
            ) : (
              <ul className="divide-y divide-separator rounded-lg border border-separator bg-background text-[13px]">
                {inbox.map((item) => (
                  <li key={item.reviewId}>
                    <NextLink
                      className="flex items-center justify-between gap-3 px-3.5 py-2 hover:bg-default/50"
                      href={`/w/${workspaceSlug}/knowledge/pages/${item.page.id}`}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <span
                          className="truncate font-medium text-foreground"
                          title={item.page.title}
                        >
                          {item.page.title}
                        </span>
                        {item.superseded ? (
                          <span className="shrink-0 rounded-full border border-warning/40 bg-warning-soft px-2 py-0.5 text-[11px] text-warning-soft-foreground">
                            Superseded
                          </span>
                        ) : null}
                      </span>
                      <span className="shrink-0 text-[11px] text-muted">
                        requested {item.requestedAt.toISOString().slice(0, 10)}
                      </span>
                    </NextLink>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="space-y-3 rounded-xl border border-separator bg-overlay p-5 shadow-sm">
            <h2 className="text-[14px] font-semibold text-foreground">
              Stale reviews
            </h2>
            <p className="text-[12px] text-muted">
              Pages past their scheduled review date.
            </p>
            <PageList
              emptyText="Nothing is overdue."
              pages={stale}
              workspaceSlug={workspaceSlug}
            />
          </section>

          <section className="space-y-3 rounded-xl border border-separator bg-overlay p-5 shadow-sm">
            <h2 className="text-[14px] font-semibold text-foreground">
              Favorites
            </h2>
            <PageList
              emptyText="Star pages you revisit — they collect here."
              pages={favorites}
              workspaceSlug={workspaceSlug}
            />
          </section>

          <section className="space-y-3 rounded-xl border border-separator bg-overlay p-5 shadow-sm">
            <h2 className="text-[14px] font-semibold text-foreground">
              Owned by you
            </h2>
            <PageList
              emptyText="You don't own any pages yet."
              pages={owned}
              workspaceSlug={workspaceSlug}
            />
          </section>

          <section className="space-y-3 rounded-xl border border-separator bg-overlay p-5 shadow-sm">
            <h2 className="text-[14px] font-semibold text-foreground">
              Recently viewed
            </h2>
            <PageList
              emptyText="Pages you open will show up here."
              pages={viewed}
              workspaceSlug={workspaceSlug}
            />
          </section>
        </div>

        <KnowledgeSharingSettings workspaceId={workspace.id} />
      </main>
    </div>
  );
}
