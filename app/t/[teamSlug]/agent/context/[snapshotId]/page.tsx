import { notFound } from "next/navigation";

import { KnowledgeHeader } from "@/components/knowledge-header";
import { MarkdownBody } from "@/components/markdown-body";
import { agentContextEnabled } from "@/lib/feature-flags";
import { getSnapshot } from "@/lib/services/agent-context";
import { requireTeamBySlug } from "@/lib/rbac";

const REASON_LABEL: Record<string, string> = {
  required: "Required",
  pinned: "Pinned by a human",
  linked: "Linked page",
  blocker: "Known blocker",
  recent: "Recently relevant",
  search: "Search result",
};

/**
 * Context preview: exactly what an agent received for a snapshot — the stored Markdown
 * (never re-rendered) plus the manifest explaining why each item is included, which
 * revision it was pinned to, and what it cost against the budget.
 */
export default async function ContextSnapshotPage({
  params,
}: {
  params: Promise<{ teamSlug: string; snapshotId: string }>;
}) {
  if (!agentContextEnabled()) notFound();
  const { teamSlug, snapshotId } = await params;
  let teamCtx;

  try {
    teamCtx = await requireTeamBySlug(teamSlug, "MEMBER");
  } catch {
    notFound();
  }
  let snapshot;

  try {
    snapshot = await getSnapshot(snapshotId, {
      type: "user",
      userId: teamCtx.user.id!,
    });
  } catch {
    notFound();
  }
  const manifest = snapshot.manifest as {
    items?: Array<{
      rank: number;
      sourceType: string;
      sourceId: string;
      reason: string;
      truncated: boolean;
      tokenEstimate: number;
      revisionId: string | null;
    }>;
  };

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <KnowledgeHeader
        backHref={`/t/${teamSlug}/settings/agents`}
        backLabel="← Agents"
        workspaceName={teamCtx.team.name}
        workspaceSlug={teamSlug}
      />
      <main className="mx-auto w-full max-w-5xl flex-1 space-y-6 px-4 py-6 md:px-6 md:py-8">
        <div>
          <h1 className="text-[18px] font-semibold tracking-tight text-foreground">
            Context snapshot
          </h1>
          <p className="mt-0.5 break-all text-[12px] text-muted">
            {snapshot.snapshotId} · {snapshot.kind} · hash{" "}
            {snapshot.contentHash.slice(0, 16)} · {snapshot.tokenEstimate}/
            {snapshot.tokenBudget} tokens ·{" "}
            {snapshot.createdAt.toISOString().slice(0, 16).replace("T", " ")}
          </p>
        </div>
        <section className="rounded-xl border border-separator bg-overlay p-4 shadow-sm">
          <h2 className="text-[12px] font-semibold uppercase tracking-wider text-muted">
            Why each item is included
          </h2>
          <ul className="mt-2 space-y-1 text-[12px]">
            {(manifest.items ?? []).map((item) => (
              <li
                key={item.rank}
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-separator bg-surface/50 px-2.5 py-1.5"
              >
                <span className="text-foreground">
                  <span className="tabular-nums text-muted">#{item.rank}</span>{" "}
                  <span className="font-medium">
                    {REASON_LABEL[item.reason] ?? item.reason}
                  </span>{" "}
                  · {item.sourceType} {item.sourceId.slice(0, 10)}
                  {item.revisionId ? ` · pinned ${item.revisionId}` : ""}
                  {item.truncated ? (
                    <span className="ml-1 rounded-full border border-warning/40 bg-warning-soft px-1.5 py-0.5 text-[11px] text-warning-soft-foreground">
                      truncated
                    </span>
                  ) : null}
                </span>
                <span className="tabular-nums text-muted">
                  ~{item.tokenEstimate} tokens
                </span>
              </li>
            ))}
          </ul>
        </section>
        <section className="rounded-xl border border-separator bg-overlay p-5 shadow-sm">
          <h2 className="text-[12px] font-semibold uppercase tracking-wider text-muted">
            Exact pack the agent received
          </h2>
          <div className="mt-3">
            <MarkdownBody
              text={snapshot.markdown ?? "(snapshot predates stored content)"}
            />
          </div>
        </section>
      </main>
    </div>
  );
}
