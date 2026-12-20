import NextLink from "next/link";
import { notFound } from "next/navigation";
import { DocumentTextIcon, FolderIcon } from "@heroicons/react/24/outline";

import { ConfirmDelete } from "@/components/confirm-delete";
import { DocsCreatePanel } from "@/components/docs-create-panel";
import { EmptyState } from "@/components/empty-state";
import { ViewToolbar } from "@/components/page-header";
import { deleteDocumentAction } from "@/lib/actions/documents";
import { prisma } from "@/lib/db";
import { canonicalKnowledgePagePath } from "@/lib/knowledge/links";
import { requireTeamBySlug } from "@/lib/rbac";
import * as projectsService from "@/lib/services/projects";
import { listDocuments } from "@/lib/services/surface";

const SHORT_DATE = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

export default async function TeamDocsPage({
  params,
}: {
  params: Promise<{ teamSlug: string }>;
}) {
  const { teamSlug } = await params;
  let teamCtx;

  try {
    teamCtx = await requireTeamBySlug(teamSlug, "GUEST");
  } catch {
    notFound();
  }
  const [docs, projects, initiatives] = await Promise.all([
    listDocuments(teamCtx.team.id),
    projectsService.listProjects(teamCtx.team.id, teamCtx.user.id),
    projectsService.listInitiatives(teamCtx.team.id, teamCtx.membership),
  ]);
  const projectName = new Map(
    projects.map((project) => [project.id, project.name]),
  );
  const initiativeName = new Map(
    initiatives.map((initiative) => [initiative.id, initiative.name]),
  );

  const linkOptions = {
    projects: projects.map((item) => ({ id: item.id, name: item.name })),
    initiatives: initiatives.map((item) => ({ id: item.id, name: item.name })),
  };
  const canEdit = teamCtx.membership.role !== "GUEST";
  const workspace = teamCtx.team.workspaceId
    ? await prisma.workspace.findUnique({
        where: { id: teamCtx.team.workspaceId },
        select: { slug: true },
      })
    : null;
  const docHref = (doc: { id: string; spaceId: string | null }) =>
    canonicalKnowledgePagePath({
      workspaceSlug: workspace?.slug,
      spaceId: doc.spaceId,
      pageId: doc.id,
    }) ?? `/t/${teamSlug}/docs/${doc.id}`;

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      <ViewToolbar
        actions={
          canEdit ? (
            <DocsCreatePanel
              initiatives={linkOptions.initiatives}
              projects={linkOptions.projects}
              teamSlug={teamSlug}
            />
          ) : null
        }
        description="Capture specs, architecture notes, and decisions for your team."
        title="Documents"
        titleAdornment={
          docs.length > 0 ? (
            <span className="text-[12px] font-normal tabular-nums text-muted">
              {docs.length}
            </span>
          ) : null
        }
      />

      <div className="verk-scroll-thin min-h-0 flex-1 overflow-y-auto px-4 py-4 md:px-6">
        <div className="mx-auto w-full max-w-6xl">
          {docs.length === 0 ? (
            <EmptyState
              description="Keep specs, architecture notes, and team decisions linked directly to projects and initiatives."
              title="No documents yet"
            />
          ) : (
            <div className="overflow-hidden rounded-lg border border-separator/80 bg-background">
              <div className="hidden items-center gap-4 border-b border-separator/70 bg-surface/50 px-4 py-2 text-[11px] font-medium text-muted md:flex">
                <span className="min-w-0 flex-1">Name</span>
                <span className="w-48 shrink-0">Location</span>
                <span className="w-28 shrink-0">Updated</span>
                <span className="w-16 shrink-0 text-right">Actions</span>
              </div>
              <ul className="divide-y divide-separator/60">
                {docs.map((doc) => {
                  const location = doc.projectId
                    ? (projectName.get(doc.projectId) ?? "Project")
                    : doc.initiativeId
                      ? (initiativeName.get(doc.initiativeId) ?? "Initiative")
                      : null;

                  return (
                    <li
                      key={doc.id}
                      className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5 text-[13px] transition-colors hover:bg-default/50 md:flex-nowrap"
                    >
                      <NextLink
                        className="flex min-w-0 flex-1 basis-full items-center gap-2.5 font-medium text-foreground transition-colors hover:text-accent md:basis-0"
                        href={docHref(doc)}
                      >
                        <DocumentTextIcon className="size-4 shrink-0 text-muted" />
                        <span className="truncate">{doc.title}</span>
                      </NextLink>
                      <div className="w-48 shrink-0 truncate text-[12px] text-muted">
                        {location ? (
                          <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-separator bg-background px-2 py-px text-[11px]">
                            <FolderIcon className="size-3 shrink-0" />
                            <span className="truncate">{location}</span>
                          </span>
                        ) : (
                          <span>—</span>
                        )}
                      </div>
                      <span className="w-28 shrink-0 text-[12px] tabular-nums text-muted">
                        {SHORT_DATE.format(doc.updatedAt)}
                      </span>
                      <div className="flex w-16 shrink-0 items-center justify-end">
                        {canEdit ? (
                          <form action={deleteDocumentAction}>
                            <input
                              name="documentId"
                              type="hidden"
                              value={doc.id}
                            />
                            <input
                              name="teamSlug"
                              type="hidden"
                              value={teamSlug}
                            />
                            <ConfirmDelete
                              submit
                              prompt="Delete document?"
                              triggerClassName="h-6 px-2 text-[11px] text-muted hover:bg-danger-soft hover:text-danger-soft-foreground"
                              variant="ghost"
                            />
                          </form>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
