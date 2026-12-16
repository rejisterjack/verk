import NextLink from "next/link";
import { notFound, redirect } from "next/navigation";
import { ChevronRightIcon } from "@heroicons/react/24/outline";

import { EmptyState } from "@/components/empty-state";
import { ViewToolbar } from "@/components/page-header";
import { SubmitButton as Button } from "@/components/submit-button";
import { diffLines, diffStats } from "@/lib/line-diff";
import { prisma } from "@/lib/db";
import { requireTeamBySlug } from "@/lib/rbac";
import {
  listDocumentRevisions,
  restoreDocumentRevision,
} from "@/lib/services/surface";

export default async function DocHistoryPage({
  params,
}: {
  params: Promise<{ teamSlug: string; docId: string }>;
}) {
  const { teamSlug, docId } = await params;
  let teamCtx;

  try {
    teamCtx = await requireTeamBySlug(teamSlug, "GUEST");
  } catch {
    notFound();
  }
  const teamId = teamCtx.team.id;
  const doc = await prisma.document.findFirst({ where: { id: docId, teamId } });

  if (!doc) notFound();
  const revisions = await listDocumentRevisions(teamId, docId);
  const canEdit = teamCtx.membership.role !== "GUEST";
  const userId = teamCtx.user.id!;

  async function restore(formData: FormData) {
    "use server";
    await restoreDocumentRevision(
      teamId,
      userId,
      String(formData.get("id") ?? ""),
    );
    redirect(`/t/${teamSlug}/docs/${docId}/history`);
  }

  return (
    <div className="flex min-h-full flex-col">
      <ViewToolbar
        actions={
          <NextLink
            className="inline-flex h-7 items-center rounded-md border border-separator bg-surface px-2.5 text-[12px] font-medium text-foreground transition-colors hover:bg-default"
            href={`/t/${teamSlug}/docs`}
          >
            ← Documents
          </NextLink>
        }
        description="Earlier versions, newest first. Each is compared with the version that replaced it."
        title={`History: ${doc.title}`}
      />
      <div className="mx-auto w-full max-w-4xl flex-1 px-4 py-6 md:px-6">
        {revisions.length === 0 ? (
          <EmptyState
            description="One is saved each time the document changes."
            title="No earlier versions yet"
          />
        ) : (
          <ul className="divide-y divide-separator rounded-xl border border-separator bg-overlay shadow-sm">
            {revisions.map((revision, index) => {
              // The version that replaced this one is the next newer revision, or the current text.
              const newer = index === 0 ? doc : revisions[index - 1]!;
              const lines = diffLines(revision.body, newer.body);
              const stats = diffStats(lines);

              return (
                <li key={revision.id} className="px-4 py-3.5 text-[13px]">
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="font-medium text-foreground">
                      {revision.title}
                    </span>
                    <span className="text-[12px] tabular-nums text-muted">
                      {revision.createdAt
                        .toISOString()
                        .slice(0, 16)
                        .replace("T", " ")}{" "}
                      · changed after this: +{stats.added} −{stats.removed}
                    </span>
                    {canEdit ? (
                      <form action={restore} className="ml-auto">
                        <input name="id" type="hidden" value={revision.id} />
                        <Button
                          className="h-7 px-2.5 text-[12px]"
                          size="sm"
                          type="submit"
                          variant="outline"
                        >
                          Restore this version
                        </Button>
                      </form>
                    ) : null}
                  </div>
                  <details className="group mt-2">
                    <summary className="flex cursor-pointer select-none list-none items-center gap-1 text-[12px] text-muted transition-colors [&::-webkit-details-marker]:hidden hover:text-foreground">
                      <ChevronRightIcon className="size-3 shrink-0 transition-transform group-open:rotate-90" />
                      Show changes
                    </summary>
                    <pre className="mt-2 max-h-72 overflow-auto rounded-md border border-separator bg-surface/60 p-2 text-[12px] leading-5">
                      {lines.map((line, i) => (
                        <div
                          key={i}
                          className={
                            line.kind === "add"
                              ? "bg-success-soft text-success-soft-foreground"
                              : line.kind === "del"
                                ? "bg-danger-soft text-danger-soft-foreground line-through"
                                : "text-muted"
                          }
                        >
                          {line.kind === "add"
                            ? "+ "
                            : line.kind === "del"
                              ? "− "
                              : "  "}
                          {line.text}
                        </div>
                      ))}
                    </pre>
                  </details>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
