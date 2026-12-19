import NextLink from "next/link";
import { notFound } from "next/navigation";
import { ChevronRightIcon } from "@heroicons/react/24/outline";

import {
  CreateDocumentForm,
  UpdateDocumentForm,
} from "@/components/docs-forms";
import { ConfirmDelete } from "@/components/confirm-delete";
import { EmptyState } from "@/components/empty-state";
import { MarkdownBody } from "@/components/markdown-body";
import { ViewToolbar } from "@/components/page-header";
import { SubmitButton as Button } from "@/components/submit-button";
import { Input, Label, TextField } from "@/components/ui/form-controls";
import {
  addDocumentCommentAction,
  deleteDocumentAction,
} from "@/lib/actions/documents";
import { prisma } from "@/lib/db";
import { canonicalKnowledgePagePath } from "@/lib/knowledge/links";
import { requireTeamBySlug } from "@/lib/rbac";
import * as projectsService from "@/lib/services/projects";
import { listDocuments } from "@/lib/services/surface";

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
    projectsService.listProjects(teamCtx.team.id,teamCtx.user.id),
    projectsService.listInitiatives(teamCtx.team.id,teamCtx.membership),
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
  // Migrated pages live at canonical workspace URLs; the team view links out to them.
  const workspace = teamCtx.team.workspaceId
    ? await prisma.workspace.findUnique({
        where: { id: teamCtx.team.workspaceId },
        select: { slug: true },
      })
    : null;
  const canonicalHref = (doc: { id: string; spaceId: string | null }) =>
    canonicalKnowledgePagePath({
      workspaceSlug: workspace?.slug,
      spaceId: doc.spaceId,
      pageId: doc.id,
    });

  return (
    <div className="flex flex-col">
      <ViewToolbar
        description="Capture specs, architecture notes, and decisions for your team."
        title="Documents"
        titleAdornment={
          docs.length > 0 ? (
            <span className="rounded-full border border-separator bg-surface px-2 py-0.5 text-[11px] font-medium tabular-nums text-muted">
              {docs.length}
            </span>
          ) : null
        }
      />

      <div className="mx-auto w-full max-w-4xl space-y-6 px-4 py-6 md:px-6">
        {canEdit ? (
          <section className="rounded-xl border border-separator bg-overlay p-5 shadow-sm">
            <div className="mb-3">
              <h2 className="text-[13px] font-semibold text-foreground">
                New document
              </h2>
              <p className="text-[11px] text-muted">
                Write in Markdown and optionally link to a project or
                initiative.
              </p>
            </div>
            <CreateDocumentForm
              initiatives={linkOptions.initiatives}
              projects={linkOptions.projects}
              teamSlug={teamSlug}
            />
          </section>
        ) : null}

        {docs.length === 0 ? (
          <EmptyState
            description="Capture specs, architecture notes, and decisions for your team."
            title="No documents yet"
          />
        ) : (
          <ul className="space-y-5">
            {docs.map((doc) => (
              <li
                key={doc.id}
                className="space-y-4 rounded-xl border border-separator bg-overlay p-5 shadow-sm"
              >
                {/* Header */}
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-separator pb-3">
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <h2 className="text-[16px] font-semibold tracking-tight text-foreground">
                      {canonicalHref(doc) ? (
                        <NextLink
                          className="hover:text-accent hover:underline"
                          href={canonicalHref(doc)!}
                        >
                          {doc.title}
                        </NextLink>
                      ) : (
                        doc.title
                      )}
                    </h2>
                    <div className="flex flex-wrap items-center gap-2 text-[11px]">
                      {doc.projectId ? (
                        <NextLink
                          className="rounded-full border border-separator bg-surface px-2 py-0.5 font-medium text-muted hover:text-accent"
                          href={`/t/${teamSlug}/projects/${doc.projectId}`}
                        >
                          Project: {projectName.get(doc.projectId) ?? "Project"}
                        </NextLink>
                      ) : null}
                      {doc.initiativeId ? (
                        <NextLink
                          className="rounded-full border border-separator bg-surface px-2 py-0.5 font-medium text-muted hover:text-accent"
                          href={`/t/${teamSlug}/initiatives`}
                        >
                          Initiative:{" "}
                          {initiativeName.get(doc.initiativeId) ?? "Initiative"}
                        </NextLink>
                      ) : null}
                      <span className="rounded-full border border-separator bg-surface px-2 py-0.5 tabular-nums text-muted">
                        {doc.comments.length}{" "}
                        {doc.comments.length === 1 ? "comment" : "comments"}
                      </span>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <NextLink
                      className="inline-flex h-7 items-center rounded-md border border-separator bg-surface px-2.5 text-[12px] font-medium text-foreground transition-colors hover:bg-default"
                      href={`/t/${teamSlug}/docs/${doc.id}/history`}
                    >
                      Version history
                    </NextLink>
                    {canEdit ? (
                      <form action={deleteDocumentAction}>
                        <input name="documentId" type="hidden" value={doc.id} />
                        <input name="teamSlug" type="hidden" value={teamSlug} />
                        <ConfirmDelete
                          submit
                          prompt="Delete document?"
                          triggerClassName="h-7 px-2.5 text-[12px] text-danger-soft-foreground hover:bg-danger-soft"
                          variant="ghost"
                        />
                      </form>
                    ) : null}
                  </div>
                </div>

                {/* Rendered markdown body */}
                <div className="rounded-lg border border-separator/70 bg-background p-4 text-[13px] leading-relaxed">
                  {doc.body ? (
                    <MarkdownBody teamSlug={teamSlug} text={doc.body} />
                  ) : (
                    <p className="italic text-muted">No content yet.</p>
                  )}
                </div>

                {/* Comments */}
                <div className="space-y-2.5">
                  {doc.comments.length > 0 ? (
                    <ul className="space-y-2 text-[13px]">
                      {doc.comments.map((comment) => (
                        <li
                          key={comment.id}
                          className="rounded-lg border border-separator bg-surface/50 px-3 py-2"
                        >
                          <p className="text-[11px] font-medium text-muted">
                            {comment.author.name ?? comment.author.email}
                          </p>
                          <p className="mt-0.5 whitespace-pre-wrap text-foreground">
                            {comment.body}
                          </p>
                        </li>
                      ))}
                    </ul>
                  ) : null}

                  {canEdit ? (
                    <form
                      data-compact-form
                      action={addDocumentCommentAction}
                      className="flex items-end gap-2"
                    >
                      <input name="teamSlug" type="hidden" value={teamSlug} />
                      <input name="documentId" type="hidden" value={doc.id} />
                      <TextField
                        isRequired
                        className="min-w-0 flex-1"
                        name="body"
                      >
                        <Label className="sr-only">Comment</Label>
                        <Input
                          className="!h-7 !min-h-7 !px-2.5 !py-0 !text-[12px] leading-none"
                          placeholder="Add a comment…"
                        />
                      </TextField>
                      <Button
                        className="h-7 px-2.5 text-[12px]"
                        size="sm"
                        type="submit"
                        variant="secondary"
                      >
                        Comment
                      </Button>
                    </form>
                  ) : null}
                </div>

                {/* Collapsible document editor */}
                {canEdit ? (
                  <details className="group border-t border-separator pt-3">
                    <summary className="flex cursor-pointer select-none list-none items-center gap-1.5 text-[12px] font-medium text-muted transition-colors [&::-webkit-details-marker]:hidden hover:text-foreground">
                      <ChevronRightIcon className="size-3 shrink-0 transition-transform group-open:rotate-90" />
                      Edit document
                    </summary>
                    <div className="mt-3 rounded-lg border border-separator bg-surface/40 p-4">
                      <UpdateDocumentForm
                        body={doc.body}
                        documentId={doc.id}
                        initiativeId={doc.initiativeId}
                        initiatives={linkOptions.initiatives}
                        projectId={doc.projectId}
                        projects={linkOptions.projects}
                        teamId={teamCtx.team.id}
                        teamSlug={teamSlug}
                        title={doc.title}
                      />
                    </div>
                  </details>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
