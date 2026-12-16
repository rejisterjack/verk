import NextLink from "next/link";
import { notFound, redirect } from "next/navigation";

import { KnowledgeAccessPanel } from "@/components/knowledge-access";
import { KnowledgeAssetsPanel } from "@/components/knowledge-assets-panel";
import { KnowledgeEditor } from "@/components/knowledge-editor";
import { KnowledgeHeader } from "@/components/knowledge-header";
import { KnowledgePageTools } from "@/components/knowledge-page-tools";
import { KnowledgeSaveTemplate } from "@/components/knowledge-save-template";
import { KnowledgeWordExport } from "@/components/knowledge-word-export";
import { KnowledgePageBody } from "@/components/knowledge-page-body";
import { ReviewerPicker } from "@/components/reviewer-picker";
import { CommentAnchorBridge } from "@/components/comment-anchor-bridge";
import { toggleFavoriteAction } from "@/lib/actions/favorites";
import {
  addPageCommentAction,
  archivePageAction,
  createPageAction,
  decideReviewAction,
  requestReviewAction,
  resolveCommentAction,
  restorePageRevisionAction,
} from "@/lib/actions/knowledge";
import { auth } from "@/lib/auth";
import { knowledgeWorkspaceEnabled } from "@/lib/feature-flags";
import { prisma } from "@/lib/db";
import { favoriteIds } from "@/lib/services/favorites";
import {
  getKnowledgePage,
  listSpacePages,
} from "@/lib/services/knowledge-pages";
import { listTemplates } from "@/lib/services/page-templates";
import { editorLabels } from "@/lib/knowledge/labels";
import { serverTranslator } from "@/lib/server-locale";

export default async function KnowledgePageView({
  params,
}: {
  params: Promise<{ workspaceSlug: string; pageId: string }>;
}) {
  if (!knowledgeWorkspaceEnabled()) notFound();
  const { workspaceSlug, pageId } = await params;
  const session = await auth();

  if (!session?.user?.id) redirect("/login");

  const principal = { type: "user" as const, userId: session.user.id };

  let detail;

  try {
    detail = await getKnowledgePage(pageId, principal);
  } catch {
    notFound();
  }

  const { page } = detail;

  if (!page.workspace || page.workspace.slug !== workspaceSlug) notFound();

  const canEdit =
    detail.access.capability === "EDIT" ||
    detail.access.capability === "MANAGE";
  const canManage = detail.access.capability === "MANAGE";
  const canComment = canEdit || detail.access.capability === "COMMENT";
  const t = await serverTranslator();
  const labels = editorLabels(t);
  const templates =
    canEdit && !page.archivedAt ? await listTemplates(page.workspaceId!) : [];
  // Favorites are team-scoped rows (kind "doc"); the team's slug is needed for the
  // toggle action's refresh, and the star state drives the header button.
  const [starred, starTeam] = await Promise.all([
    favoriteIds(session.user.id, page.teamId, "doc"),
    prisma.team.findUnique({
      where: { id: page.teamId },
      select: { slug: true },
    }),
  ]);

  async function toggleStarAction() {
    "use server";
    if (!starTeam) return;
    await toggleFavoriteAction(starTeam.slug, "doc", page.id);
  }
  // The approved pointer survives draft edits: whenever the working copy moved past it,
  // readers must know the page they see is not the approved version.
  const approvedWithDrafts = Boolean(
    page.approvedRevisionId &&
    page.currentRevisionId !== page.approvedRevisionId,
  );
  // Move targets: the space's pages this user can see (the service enforces cycles).
  const spacePages = page.spaceId
    ? await listSpacePages(page.spaceId, principal).catch(() => [])
    : [];
  const depthOf = (id: string | null): number => {
    const byId = new Map(spacePages.map((p) => [p.id, p]));
    let depth = 0;
    let cursor = byId.get(id ?? "")?.parentId ?? null;

    while (cursor && depth < 32) {
      depth += 1;
      cursor = byId.get(cursor)?.parentId ?? null;
    }

    return depth;
  };

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <KnowledgeHeader
        backHref={`/w/${workspaceSlug}/knowledge/spaces/${page.spaceId}`}
        backLabel={`← ${page.space?.name ?? "Space"}`}
        workspaceName={page.workspace.name}
        workspaceSlug={workspaceSlug}
      />
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-6 md:px-6 md:py-8">
        <div className="grid gap-8 lg:grid-cols-[1fr_260px]">
          <div className="min-w-0 space-y-6">
            <nav
              aria-label="Breadcrumb"
              className="flex flex-wrap items-center gap-1 text-[12px] text-muted"
            >
              <NextLink
                className="inline-flex min-h-6 items-center hover:text-foreground"
                href={`/w/${workspaceSlug}/knowledge/spaces/${page.spaceId}`}
              >
                {page.space?.name ?? "Space"}
              </NextLink>
              {detail.ancestors.map((ancestor) => (
                <span key={ancestor.id} className="flex items-center gap-1">
                  <span aria-hidden="true">/</span>
                  <NextLink
                    className="inline-flex min-h-6 items-center hover:text-foreground"
                    href={`/w/${workspaceSlug}/knowledge/pages/${ancestor.id}`}
                  >
                    {ancestor.title}
                  </NextLink>
                </span>
              ))}
              <span className="flex items-center gap-1">
                <span aria-hidden="true">/</span>
                <span className="text-foreground">{page.title}</span>
              </span>
            </nav>
            {canEdit && !page.archivedAt ? (
              <form
                action={createPageAction.bind(
                  null,
                  workspaceSlug,
                  page.spaceId!,
                )}
                className="flex flex-wrap items-center gap-2 rounded-lg border border-separator bg-surface/50 p-3"
              >
                <input name="parentId" type="hidden" value={page.id} />
                <input
                  required
                  aria-label={t("knowledge.newSubpageTitle")}
                  className="h-8 min-w-40 flex-1 rounded-md border border-separator bg-background px-2.5 text-[13px] text-foreground"
                  name="title"
                  placeholder={t("knowledge.newSubpageTitle")}
                />
                <select
                  aria-label={t("knowledge.startFromTemplate")}
                  className="h-8 w-full rounded-md border border-separator bg-background px-2 text-[13px] text-foreground sm:w-auto sm:max-w-48"
                  defaultValue=""
                  name="templateId"
                >
                  <option value="">{t("knowledge.blankPage")}</option>
                  {templates.map((template) => (
                    <option key={template.id} value={template.id}>
                      {template.name}
                    </option>
                  ))}
                </select>
                <button
                  className="h-8 rounded-md border border-separator bg-surface px-3 text-[12px] font-medium text-foreground hover:bg-default"
                  type="submit"
                >
                  {t("knowledge.addSubpage")}
                </button>
              </form>
            ) : null}
            <p className="text-[12px] text-muted">
              Updated {page.updatedAt.toISOString().slice(0, 10)}
              {page.updatedBy?.name ? ` by ${page.updatedBy.name}` : ""}
              {` · revision ${page.revision}`}
              {page.lifecycle !== "DRAFT"
                ? ` · ${page.lifecycle.toLowerCase()}`
                : ""}
              {approvedWithDrafts ? (
                <span className="ml-2 rounded-full border border-warning/40 bg-warning-soft px-2 py-0.5 text-[11px] text-warning-soft-foreground">
                  Approved version with draft changes
                </span>
              ) : null}
            </p>
            {starTeam ? (
              <form action={toggleStarAction}>
                <button
                  className="inline-flex h-7 items-center rounded-md border border-separator bg-surface px-2.5 text-[12px] font-medium text-foreground transition-colors hover:bg-default"
                  title="Favorites"
                  type="submit"
                >
                  {starred.has(page.id) ? "★ Favorited" : "☆ Favorite"}
                </button>
              </form>
            ) : null}
            {canEdit ? (
              <KnowledgeEditor
                initialBody={page.body}
                initialRevision={page.revision}
                initialTitle={page.title}
                labels={labels}
                pageId={page.id}
                teamId={page.teamId}
                workspaceId={page.workspaceId!}
                workspaceSlug={workspaceSlug}
              />
            ) : (
              <div className="space-y-3">
                <h1 className="text-[22px] font-semibold tracking-tight text-foreground">
                  {page.title}
                </h1>
                {page.body ? (
                  <div className="rounded-lg border border-separator bg-background p-4">
                    <KnowledgePageBody
                      label={page.title}
                      markdown={page.body}
                    />
                  </div>
                ) : (
                  <p className="text-[13px] italic text-muted">
                    No content yet.
                  </p>
                )}
              </div>
            )}
            {page.links.length > 0 ? (
              <section className="space-y-3 rounded-xl border border-separator bg-overlay p-5 shadow-sm">
                <h2 className="text-[14px] font-semibold text-foreground">
                  Linked work
                </h2>
                <ul className="space-y-1.5 text-[13px]">
                  {page.links.map((link) => (
                    <li key={link.id}>
                      {link.project ? (
                        <NextLink
                          className="font-medium text-accent hover:underline"
                          href={`/t/${link.project.team.slug}/projects/${link.project.id}`}
                        >
                          Project: {link.project.name}
                        </NextLink>
                      ) : null}
                      {link.issue ? (
                        <NextLink
                          className="font-medium text-accent hover:underline"
                          href={`/t/${link.issue.team.slug}/issues/${link.issue.number}`}
                        >
                          Issue #{link.issue.number}: {link.issue.title}
                        </NextLink>
                      ) : null}
                      {link.initiative ? (
                        <NextLink
                          className="font-medium text-accent hover:underline"
                          href={`/t/${link.initiative.team.slug}/initiatives`}
                        >
                          Initiative: {link.initiative.name}
                        </NextLink>
                      ) : null}
                      {link.milestone ? (
                        <span className="text-muted">
                          Milestone: {link.milestone.name} (
                          {link.milestone.project.name})
                        </span>
                      ) : null}
                      {link.canonicalPin ? (
                        <span className="ml-2 rounded-full border border-separator bg-surface px-2 py-0.5 text-[11px] text-muted">
                          Pinned
                        </span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            {detail.backlinks.length > 0 ? (
              <section className="space-y-3 rounded-xl border border-separator bg-overlay p-5 shadow-sm">
                <h2 className="text-[14px] font-semibold text-foreground">
                  Backlinks
                </h2>
                <ul className="space-y-1.5 text-[13px]">
                  {detail.backlinks.map((referrer) => (
                    <li key={referrer.id}>
                      <NextLink
                        className="font-medium text-accent hover:underline"
                        href={`/w/${workspaceSlug}/knowledge/pages/${referrer.id}`}
                      >
                        {referrer.title}
                      </NextLink>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
            <section className="space-y-3 rounded-xl border border-separator bg-overlay p-5 shadow-sm">
              <h2 className="text-[14px] font-semibold text-foreground">
                Review
              </h2>
              <p className="text-[12px] text-muted">
                Status:{" "}
                <span className="font-medium text-foreground">
                  {page.lifecycle.toLowerCase()}
                </span>
                {approvedWithDrafts ? (
                  <span>
                    {" "}
                    · the approved revision stays the published version until a
                    new review
                  </span>
                ) : null}
                {page.reviewDueAt
                  ? ` · review due ${page.reviewDueAt.toISOString().slice(0, 10)}`
                  : ""}
                {page.reviewDueAt && page.reviewDueAt < new Date() ? (
                  <span className="ml-1 rounded-full border border-warning/40 bg-warning-soft px-2 py-0.5 text-[11px] text-warning-soft-foreground">
                    Stale
                  </span>
                ) : null}
              </p>
              {detail.reviews.slice(0, 3).map((review) => (
                <div
                  key={review.id}
                  className="rounded-lg border border-separator bg-surface/50 px-3 py-2 text-[12px]"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-foreground">
                      {review.status.toLowerCase()}
                    </span>
                    <span className="text-muted">
                      revision #
                      {detail.revisions.find((r) => r.id === review.revisionId)
                        ?.revisionNumber ?? "?"}
                    </span>
                    {review.superseded ? (
                      <span className="rounded-full border border-warning/40 bg-warning-soft px-2 py-0.5 text-[11px] text-warning-soft-foreground">
                        Superseded by later edits
                      </span>
                    ) : null}
                    {review.status === "PENDING" && canComment ? (
                      <span className="ml-auto flex items-center gap-1">
                        <form
                          action={decideReviewAction.bind(
                            null,
                            workspaceSlug,
                            page.id,
                          )}
                        >
                          <input
                            name="reviewId"
                            type="hidden"
                            value={review.id}
                          />
                          <input
                            name="decision"
                            type="hidden"
                            value="APPROVED"
                          />
                          <button
                            className="rounded-md px-2 py-1 font-medium text-success-soft-foreground hover:bg-success-soft"
                            type="submit"
                          >
                            Approve
                          </button>
                        </form>
                        <form
                          action={decideReviewAction.bind(
                            null,
                            workspaceSlug,
                            page.id,
                          )}
                        >
                          <input
                            name="reviewId"
                            type="hidden"
                            value={review.id}
                          />
                          <input
                            name="decision"
                            type="hidden"
                            value="REJECTED"
                          />
                          <button
                            className="rounded-md px-2 py-1 font-medium text-danger-soft-foreground hover:bg-danger-soft"
                            type="submit"
                          >
                            Reject
                          </button>
                        </form>
                      </span>
                    ) : null}
                  </div>
                </div>
              ))}
              {canEdit && page.lifecycle !== "IN_REVIEW" ? (
                <form
                  action={requestReviewAction.bind(
                    null,
                    workspaceSlug,
                    page.id,
                  )}
                  className="flex items-start gap-2"
                >
                  <ReviewerPicker workspaceId={page.workspaceId!} />
                  <button
                    className="h-8 rounded-md border border-separator bg-surface px-3 text-[12px] font-medium text-foreground transition-colors hover:bg-default"
                    type="submit"
                  >
                    Request review
                  </button>
                </form>
              ) : null}
            </section>
            <section className="space-y-4 rounded-xl border border-separator bg-overlay p-5 shadow-sm">
              <h2 className="text-[14px] font-semibold text-foreground">
                Comments
              </h2>
              {page.comments.length === 0 ? (
                <p className="text-[12px] text-muted">No comments yet.</p>
              ) : (
                <ul className="space-y-3 text-[13px]">
                  {page.comments.map((comment) => (
                    <li
                      key={comment.id}
                      className="rounded-lg border border-separator bg-surface/50 px-3 py-2"
                    >
                      <p className="text-[11px] font-medium text-muted">
                        {comment.author.name ?? "Unknown"}
                      </p>
                      {(comment.anchor as { quote?: string } | null)?.quote ? (
                        <blockquote className="mt-1 border-l-2 border-separator pl-2 text-[12px] italic text-muted">
                          {(comment.anchor as { quote: string }).quote}
                        </blockquote>
                      ) : null}
                      <p className="mt-0.5 whitespace-pre-wrap text-foreground">
                        {comment.body}
                      </p>
                      {canComment ? (
                        <form
                          action={resolveCommentAction.bind(
                            null,
                            workspaceSlug,
                            page.id,
                          )}
                          className="mt-1"
                        >
                          <input
                            name="commentId"
                            type="hidden"
                            value={comment.id}
                          />
                          {comment.resolvedAt ? (
                            <>
                              <input name="reopen" type="hidden" value="1" />
                              <button
                                className="text-[11px] font-medium text-muted hover:text-foreground"
                                type="submit"
                              >
                                Reopen
                              </button>
                            </>
                          ) : (
                            <button
                              className="text-[11px] font-medium text-muted hover:text-foreground"
                              type="submit"
                            >
                              Resolve
                            </button>
                          )}
                        </form>
                      ) : null}
                      {comment.replies.length > 0 ? (
                        <ul className="mt-2 space-y-2 border-l border-separator pl-3">
                          {comment.replies.map((reply) => (
                            <li key={reply.id}>
                              <p className="text-[11px] font-medium text-muted">
                                {reply.author.name ?? "Unknown"}
                              </p>
                              <p className="mt-0.5 whitespace-pre-wrap text-foreground">
                                {reply.body}
                              </p>
                            </li>
                          ))}
                        </ul>
                      ) : null}
                      {canComment ? (
                        <form
                          action={addPageCommentAction.bind(
                            null,
                            workspaceSlug,
                            page.id,
                          )}
                          className="mt-2 flex items-center gap-2"
                        >
                          <input
                            name="parentId"
                            type="hidden"
                            value={comment.id}
                          />
                          <input
                            required
                            aria-label={`Reply to ${comment.author.name ?? "comment"}`}
                            className="h-7 min-w-0 flex-1 rounded-md border border-separator bg-background px-2.5 text-[12px] text-foreground"
                            name="body"
                            placeholder="Reply…"
                          />
                          <button
                            className="h-7 rounded-md border border-separator bg-surface px-2.5 text-[12px] font-medium text-foreground transition-colors hover:bg-default"
                            type="submit"
                          >
                            Reply
                          </button>
                        </form>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
              {canComment ? (
                <form
                  action={addPageCommentAction.bind(
                    null,
                    workspaceSlug,
                    page.id,
                  )}
                  className="space-y-1"
                >
                  <CommentAnchorBridge />
                  <input id="comment-anchor" name="anchor" type="hidden" />
                  <p
                    className="hidden text-[11px] text-muted"
                    id="comment-anchor-preview"
                  />
                  <div className="flex items-center gap-2">
                    <input
                      required
                      aria-label="Add a comment"
                      className="h-8 min-w-0 flex-1 rounded-md border border-separator bg-background px-2.5 text-[13px] text-foreground"
                      id="comment-body"
                      name="body"
                      placeholder="Add a comment…"
                    />
                    <button
                      className="h-8 rounded-md bg-accent px-3 text-[12px] font-medium text-accent-foreground transition-colors hover:bg-accent/90"
                      type="submit"
                    >
                      Comment
                    </button>
                  </div>
                </form>
              ) : null}
            </section>
          </div>
          <aside className="space-y-6">
            <KnowledgeAccessPanel
              canManage={canManage}
              inheritAccess={page.inheritAccess}
              targetId={page.id}
              targetKind="page"
              workspaceId={page.workspaceId!}
            />
            <KnowledgeAssetsPanel
              canEdit={canEdit && !page.archivedAt}
              pageId={page.id}
              workspaceId={page.workspaceId!}
            />
            {canEdit && !page.archivedAt ? (
              <KnowledgePageTools
                currentParentId={page.parentId}
                labels={{
                  organize: t("knowledge.organize"),
                  moveUnder: t("knowledge.moveUnder"),
                  spaceRoot: t("knowledge.spaceRoot"),
                  moveToTop: t("knowledge.moveToTop"),
                  couldNotMove: t("knowledge.couldNotMove"),
                }}
                pageId={page.id}
                pages={spacePages.map((p) => ({
                  id: p.id,
                  title: p.title,
                  depth: depthOf(p.id),
                }))}
                workspaceId={page.workspaceId!}
              />
            ) : null}
            {detail.headings.length > 0 ? (
              <section className="rounded-xl border border-separator bg-overlay p-4 shadow-sm">
                <h2 className="text-[12px] font-semibold uppercase tracking-wider text-muted">
                  {t("knowledge.outline")}
                </h2>
                <ul className="mt-2 space-y-1 text-[12px]">
                  {detail.headings.map((heading, index) => (
                    <li
                      key={index}
                      style={{ paddingLeft: `${(heading.level - 1) * 10}px` }}
                    >
                      <span className="text-foreground">{heading.text}</span>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            <section className="rounded-xl border border-separator bg-overlay p-4 shadow-sm">
              <h2 className="text-[12px] font-semibold uppercase tracking-wider text-muted">
                {t("knowledge.export")}
              </h2>
              <a
                download
                className="mt-2 flex min-h-6 items-center text-[12px] font-medium text-accent hover:underline"
                href={`/api/workspaces/${page.workspaceId}/knowledge/pages/${page.id}/export`}
              >
                {t("knowledge.downloadMd")}
              </a>
              <a
                className="mt-1 flex min-h-6 items-center text-[12px] font-medium text-accent hover:underline"
                href={`/w/${workspaceSlug}/knowledge/pages/${page.id}/print`}
                rel="noopener noreferrer"
                target="_blank"
              >
                {t("knowledge.downloadPdf")}
              </a>
              <KnowledgeWordExport
                body={page.body}
                label={t("editor.exportWord")}
                title={page.title}
              />
            </section>

            {canEdit && !page.archivedAt ? (
              <KnowledgeSaveTemplate
                body={page.body}
                labels={{
                  heading: t("knowledge.templates"),
                  saveAsTemplate: t("knowledge.saveAsTemplate"),
                  name: t("knowledge.templateName"),
                  placeholder: t("knowledge.templateNamePlaceholder"),
                  saved: t("knowledge.templateSaved"),
                  failed: t("knowledge.templateFailed"),
                }}
                title={page.title}
                workspaceId={page.workspaceId!}
              />
            ) : null}

            <section className="rounded-xl border border-separator bg-overlay p-4 shadow-sm">
              <h2 className="text-[12px] font-semibold uppercase tracking-wider text-muted">
                {t("knowledge.history")}
              </h2>
              <ul className="mt-2 space-y-2 text-[12px]">
                {detail.revisions.map((revision) => (
                  <li
                    key={revision.id}
                    className="flex items-center justify-between gap-2"
                  >
                    <span className="text-muted">
                      #{revision.revisionNumber} · {revision.kind.toLowerCase()}
                      {revision.id === page.currentRevisionId
                        ? ` · ${t("knowledge.current")}`
                        : ""}
                      {revision.id === detail.approvedRevisionId
                        ? ` · ${t("knowledge.approved")}`
                        : ""}
                    </span>
                    {canEdit && revision.id !== page.currentRevisionId ? (
                      <form
                        action={restorePageRevisionAction.bind(
                          null,
                          workspaceSlug,
                          page.id,
                        )}
                      >
                        <input
                          name="revisionId"
                          type="hidden"
                          value={revision.id}
                        />
                        <button
                          className="font-medium text-accent hover:underline"
                          type="submit"
                        >
                          {t("knowledge.restore")}
                        </button>
                      </form>
                    ) : null}
                  </li>
                ))}
              </ul>
            </section>

            {canEdit ? (
              <section className="rounded-xl border border-separator bg-overlay p-4 shadow-sm">
                <h2 className="text-[12px] font-semibold uppercase tracking-wider text-muted">
                  {t("knowledge.dangerZone")}
                </h2>
                {page.archivedAt ? (
                  <p className="mt-2 text-[12px] text-muted">
                    {t("knowledge.archivedNote")}
                  </p>
                ) : (
                  <form
                    action={archivePageAction.bind(
                      null,
                      workspaceSlug,
                      page.spaceId!,
                    )}
                  >
                    <input name="pageId" type="hidden" value={page.id} />
                    <button
                      className="mt-2 text-[12px] font-medium text-danger-soft-foreground hover:bg-danger-soft rounded-md px-2 py-1"
                      type="submit"
                    >
                      {t("knowledge.archivePage")}
                    </button>
                  </form>
                )}
              </section>
            ) : null}
          </aside>
        </div>
      </main>
    </div>
  );
}
