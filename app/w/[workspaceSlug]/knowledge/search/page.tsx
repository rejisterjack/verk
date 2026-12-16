import NextLink from "next/link";
import { notFound, redirect } from "next/navigation";

import { EmptyState } from "@/components/empty-state";
import { KnowledgeHeader } from "@/components/knowledge-header";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { knowledgeWorkspaceEnabled } from "@/lib/feature-flags";
import { searchKnowledgePages } from "@/lib/services/knowledge-pages";
import { listKnowledgeSpaces } from "@/lib/services/knowledge-spaces";

/**
 * Permission-filtered knowledge search. The ACL is applied before ranking and limiting
 * in the service, and every filter (space, lifecycle, updated date) narrows the
 * candidate set before the ACL resolution.
 */
export default async function KnowledgeSearchPage({
  params,
  searchParams,
}: {
  params: Promise<{ workspaceSlug: string }>;
  searchParams: Promise<{
    q?: string;
    spaceId?: string;
    lifecycle?: string;
    updatedWithinDays?: string;
  }>;
}) {
  if (!knowledgeWorkspaceEnabled()) notFound();
  const { workspaceSlug } = await params;
  const filters = await searchParams;
  const session = await auth();

  if (!session?.user?.id) redirect("/login");

  const membership = await prisma.workspaceMember.findFirst({
    where: { userId: session.user.id, workspace: { slug: workspaceSlug } },
    include: { workspace: { select: { id: true, name: true } } },
  });

  if (!membership) notFound();

  const principal = { type: "user" as const, userId: session.user.id };
  const [spaces, results] = await Promise.all([
    listKnowledgeSpaces(membership.workspace.id, principal),
    searchKnowledgePages(membership.workspace.id, principal, {
      query: filters.q,
      spaceId: filters.spaceId,
      lifecycle: filters.lifecycle,
      updatedWithinDays: filters.updatedWithinDays
        ? Number(filters.updatedWithinDays)
        : undefined,
    }),
  ]);

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <KnowledgeHeader
        backHref={`/w/${workspaceSlug}/knowledge`}
        backLabel="← Knowledge"
        workspaceName={membership.workspace.name}
        workspaceSlug={workspaceSlug}
      />
      <main className="mx-auto w-full max-w-3xl flex-1 space-y-5 px-4 py-6 md:px-6">
        <h1 className="text-[18px] font-semibold tracking-tight text-foreground">
          Search knowledge
        </h1>
        <form className="flex flex-wrap items-center gap-2 rounded-lg border border-separator bg-surface/50 p-3">
          <input
            aria-label="Search query"
            className="h-8 min-w-0 flex-1 rounded-md border border-separator bg-background px-2.5 text-[13px] text-foreground"
            defaultValue={filters.q ?? ""}
            name="q"
            placeholder="Search pages…"
          />
          <select
            aria-label="Space filter"
            className="h-8 rounded-md border border-separator bg-background px-2 text-[12px] text-foreground"
            defaultValue={filters.spaceId ?? ""}
            name="spaceId"
          >
            <option value="">All spaces</option>
            {spaces.map((space) => (
              <option key={space.id} value={space.id}>
                {space.name}
              </option>
            ))}
          </select>
          <select
            aria-label="Lifecycle filter"
            className="h-8 rounded-md border border-separator bg-background px-2 text-[12px] text-foreground"
            defaultValue={filters.lifecycle ?? ""}
            name="lifecycle"
          >
            <option value="">Any lifecycle</option>
            <option value="DRAFT">Draft</option>
            <option value="IN_REVIEW">In review</option>
            <option value="APPROVED">Approved</option>
            <option value="DEPRECATED">Deprecated</option>
          </select>
          <select
            aria-label="Updated filter"
            className="h-8 rounded-md border border-separator bg-background px-2 text-[12px] text-foreground"
            defaultValue={filters.updatedWithinDays ?? ""}
            name="updatedWithinDays"
          >
            <option value="">Any time</option>
            <option value="7">Last 7 days</option>
            <option value="30">Last 30 days</option>
            <option value="90">Last 90 days</option>
          </select>
          <button
            className="h-8 rounded-md bg-accent px-3 text-[12px] font-medium text-accent-foreground"
            type="submit"
          >
            Search
          </button>
        </form>

        {!filters.q ? (
          <EmptyState
            description="Type a query to search every page you can access."
            title="Search pages"
          />
        ) : results.length === 0 ? (
          <EmptyState
            description={`No accessible pages match "${filters.q}".`}
            title="No results"
          />
        ) : (
          <div className="space-y-2">
            <p className="text-[12px] tabular-nums text-muted">
              {results.length} {results.length === 1 ? "page" : "pages"}
            </p>
            <ul className="divide-y divide-separator rounded-lg border border-separator bg-background">
              {results.map((result) => {
                const page = result as {
                  id: string;
                  title: string;
                  snippet: string;
                  updatedAt: Date;
                  space?: { name: string } | null;
                };

                return (
                  <li key={page.id}>
                    <NextLink
                      className="block px-3.5 py-2.5 hover:bg-default/50"
                      href={`/w/${workspaceSlug}/knowledge/pages/${page.id}`}
                    >
                      <p className="text-[13px] font-medium text-foreground">
                        {page.title}
                        <span className="ml-2 rounded-full border border-separator bg-surface px-2 py-0.5 text-[11px] font-normal text-muted">
                          {page.space?.name ?? "Space"}
                        </span>
                      </p>
                      <p className="mt-0.5 line-clamp-2 text-[12px] text-muted">
                        {page.snippet}
                      </p>
                    </NextLink>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </main>
    </div>
  );
}
