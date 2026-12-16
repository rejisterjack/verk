import { notFound } from "next/navigation";

import { AgentBriefActions } from "@/components/agent-brief-actions";
import { MarkdownBody } from "@/components/markdown-body";
import { agentContextEnabled } from "@/lib/feature-flags";
import { previewContext } from "@/lib/services/agent-context";
import { requireTeamBySlug } from "@/lib/rbac";

const KINDS = new Set(["issue", "feature", "phase", "project"]);
const KIND_LABEL: Record<string, string> = {
  issue: "Issue",
  feature: "Feature",
  phase: "Phase",
  project: "Project",
};

/**
 * The human-readable "Agent brief": exactly the pack an agent would receive for
 * this target — same collection, ranking, and budgeting — rendered for people.
 * Nothing is persisted here; "Create snapshot" hands the target to the
 * agent-control plane, which is the only path that writes a snapshot.
 */
export default async function AgentBriefPage({
  params,
  searchParams,
}: {
  params: Promise<{ teamSlug: string }>;
  searchParams: Promise<{ kind?: string; id?: string }>;
}) {
  if (!agentContextEnabled()) notFound();
  const { teamSlug } = await params;
  const { kind, id } = await searchParams;

  if (!kind || !id || !KINDS.has(kind)) notFound();
  let teamCtx;

  try {
    teamCtx = await requireTeamBySlug(teamSlug, "MEMBER");
  } catch {
    notFound();
  }
  let preview;

  try {
    preview = await previewContext({ kind, id } as never, {
      type: "user",
      userId: teamCtx.user.id!,
    });
  } catch {
    notFound();
  }
  const items = preview.manifest.items ?? [];
  const elided = items.filter((item) => item.truncated).length;
  // The pack opens with the target's own heading — `# Issue #12: Fix login`,
  // `# Phase: …`, `# Project: …` — which says far more to a person than an id.
  const heading =
    preview.markdown.match(/^# (.+)$/m)?.[1] ?? `${KIND_LABEL[kind]} ${id}`;

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <header className="border-b border-separator bg-surface">
        <div className="mx-auto flex w-full max-w-4xl flex-wrap items-center justify-between gap-3 px-4 py-4 md:px-6">
          <div className="min-w-0">
            <p className="text-[11px] font-medium uppercase tracking-wide text-muted">
              Agent brief
            </p>
            <h1 className="text-[16px] font-semibold text-foreground">
              {heading}
            </h1>
            <p className="mt-1 text-[12px] tabular-nums text-muted">
              ~{preview.tokenEstimate.toLocaleString()} /{" "}
              {preview.tokenBudget.toLocaleString()} tokens · {items.length}{" "}
              {items.length === 1 ? "source" : "sources"}
              {elided > 0
                ? ` · ${elided} over-budget source${elided === 1 ? "" : "s"} elided`
                : ""}{" "}
              · hash {preview.contentHash.slice(0, 12)}
            </p>
          </div>
          <AgentBriefActions
            kind={kind}
            markdown={preview.markdown}
            targetId={id}
            teamId={teamCtx.team.id}
            teamSlug={teamSlug}
          />
        </div>
      </header>
      <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-6 md:px-6">
        <div className="rounded-xl border border-separator bg-overlay p-5 shadow-sm">
          <MarkdownBody text={preview.markdown} />
        </div>
      </main>
    </div>
  );
}
