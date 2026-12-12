import NextLink from "next/link";
import { notFound, redirect } from "next/navigation";

import { EmptyState } from "@/components/empty-state";
import { KnowledgeAccessPanel } from "@/components/knowledge-access";
import { KnowledgeHeader } from "@/components/knowledge-header";
import { createPageAction } from "@/lib/actions/knowledge";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { knowledgeWorkspaceEnabled } from "@/lib/feature-flags";
import { listSpacePages } from "@/lib/services/knowledge-pages";
import { resolveSpaceAccess } from "@/lib/services/knowledge-policy";
import { listTemplates } from "@/lib/services/page-templates";
import { serverTranslator } from "@/lib/server-locale";

type PageNode = {
  id: string;
  title: string;
  parentId: string | null;
  lifecycle: string;
  updatedAt: Date;
};

function PageTree({
  nodes,
  parentId,
  depth,
  workspaceSlug,
}: {
  nodes: PageNode[];
  parentId: string | null;
  depth: number;
  workspaceSlug: string;
}) {
  const children = nodes.filter((node) => node.parentId === parentId);

  return (
    <ul className="space-y-0.5">
      {children.map((node) => (
        <li key={node.id}>
          <NextLink
            className={`flex items-center justify-between gap-3 rounded-md px-3 py-1.5 text-[13px] transition-colors hover:bg-default/50 ${
              depth > 0 ? "ml-4 border-l border-separator pl-4" : ""
            }`}
            href={`/w/${workspaceSlug}/knowledge/pages/${node.id}`}
          >
            <span className="flex min-w-0 items-center gap-2">
              <span
                className="truncate font-medium text-foreground"
                title={node.title}
              >
                {node.title}
              </span>
              {node.lifecycle === "DEPRECATED" ? (
                <span className="rounded-full border border-warning/40 bg-warning-soft px-2 py-0.5 text-[11px] text-warning-soft-foreground">
                  Deprecated
                </span>
              ) : null}
            </span>
            <span className="shrink-0 text-[12px] tabular-nums text-muted">
              {node.updatedAt.toISOString().slice(0, 10)}
            </span>
          </NextLink>
          <PageTree
            depth={depth + 1}
            nodes={nodes}
            parentId={node.id}
            workspaceSlug={workspaceSlug}
          />
        </li>
      ))}
    </ul>
  );
}

export default async function KnowledgeSpacePage({
  params,
}: {
  params: Promise<{ workspaceSlug: string; spaceId: string }>;
}) {
  if (!knowledgeWorkspaceEnabled()) notFound();
  const { workspaceSlug, spaceId } = await params;
  const session = await auth();

  if (!session?.user?.id) redirect("/login");

  const principal = { type: "user" as const, userId: session.user.id };
  const access = await resolveSpaceAccess(spaceId, principal);

  if (!access.capability) notFound();

  const space = await prisma.knowledgeSpace.findFirst({
    where: { id: spaceId, workspace: { slug: workspaceSlug } },
    include: {
      workspace: { select: { name: true } },
      team: { select: { name: true } },
    },
  });

  if (!space) notFound();

  const pages = await listSpacePages(spaceId, principal);
  const canEdit =
    access.capability === "EDIT" || access.capability === "MANAGE";
  const templates = canEdit ? await listTemplates(space.workspaceId) : [];
  const t = await serverTranslator();

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <KnowledgeHeader
        backHref={`/w/${workspaceSlug}/knowledge`}
        backLabel="← Knowledge"
        workspaceName={space.workspace.name}
        workspaceSlug={workspaceSlug}
      />
      <main className="mx-auto w-full max-w-5xl flex-1 space-y-6 px-4 py-6 md:px-6 md:py-8">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-separator pb-4">
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-[18px] font-semibold tracking-tight text-foreground">
                {space.name}
              </h1>
              {space.visibility === "RESTRICTED" ? (
                <span className="rounded-full border border-separator bg-surface px-2.5 py-0.5 text-[11px] font-medium text-muted">
                  Restricted
                </span>
              ) : null}
            </div>
            <p className="mt-0.5 text-[13px] text-muted">
              {space.description || "No description."}
              {space.team ? ` · Home team: ${space.team.name}` : ""}
            </p>
          </div>
          <a
            className="inline-flex h-7 items-center rounded-md border border-separator bg-surface px-2.5 text-[12px] font-medium text-foreground transition-colors hover:bg-default"
            href={`/api/workspaces/${space.workspaceId}/knowledge/spaces/${space.id}/export`}
          >
            Export Markdown ZIP
          </a>
        </div>

        {canEdit ? (
          <form
            action={createPageAction.bind(null, workspaceSlug, spaceId)}
            className="flex flex-wrap items-center gap-2 rounded-lg border border-separator bg-surface/50 p-3"
          >
            <input
              required
              aria-label={t("knowledge.newPageTitle")}
              className="h-8 min-w-0 flex-1 rounded-md border border-separator bg-background px-2.5 text-[13px] text-foreground"
              name="title"
              placeholder={t("knowledge.newPageTitle")}
            />
            <select
              aria-label={t("knowledge.startFromTemplate")}
              className="h-8 max-w-56 rounded-md border border-separator bg-background px-2 text-[13px] text-foreground"
              defaultValue=""
              name="templateId"
            >
              <option value="">{t("knowledge.blankPage")}</option>
              {templates.map((tpl) => (
                <option key={tpl.id} value={tpl.id}>
                  {tpl.name}
                  {tpl.source === "workspace" ? " ·" : ""}
                </option>
              ))}
            </select>
            <button
              className="h-8 rounded-md bg-accent px-3 text-[12px] font-medium text-accent-foreground transition-colors hover:bg-accent/90"
              type="submit"
            >
              {t("knowledge.createPage")}
            </button>
          </form>
        ) : null}

        {pages.length === 0 ? (
          <EmptyState
            description="Create the first page to start this space's tree."
            title="No pages yet"
          />
        ) : (
          <section className="rounded-xl border border-separator bg-overlay p-4 shadow-sm">
            <PageTree
              depth={0}
              nodes={pages.map((page) => ({
                id: page.id,
                title: page.title,
                parentId: page.parentId,
                lifecycle: page.lifecycle,
                updatedAt: page.updatedAt,
              }))}
              parentId={null}
              workspaceSlug={workspaceSlug}
            />
          </section>
        )}

        {access.capability === "MANAGE" ? (
          <KnowledgeAccessPanel
            canManage
            targetId={space.id}
            targetKind="space"
            workspaceId={space.workspaceId}
          />
        ) : null}
      </main>
    </div>
  );
}
