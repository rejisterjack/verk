"use client";

import type { LocalIssue } from "@/lib/offline/db";

import { useParams } from "next/navigation";
import { useEffect, useState } from "react";

import { IssueEditor } from "@/components/issue-editor";
import { getLocalIssue, subscribeIssues } from "@/lib/offline/issue-repository";

export default function TmpIssuePage() {
  const params = useParams<{ teamSlug: string; tmpId: string }>();
  const [issue, setIssue] = useState<LocalIssue | null>(null);
  const [teamId, setTeamId] = useState<string | null>(null);

  useEffect(() => {
    const load = async () => {
      // Resolve teamId from cached teams by slug
      const { getOfflineDb } = await import("@/lib/offline/db");
      const db = getOfflineDb();
      const team = await db.teams.where("slug").equals(params.teamSlug).first();

      if (!team) return;
      setTeamId(team.id);
      const local = await getLocalIssue(team.id, params.tmpId);

      setIssue(local ?? null);
    };

    void load();
    const unsub = subscribeIssues(() => void load());

    return unsub;
  }, [params.teamSlug, params.tmpId]);

  if (!issue || !teamId) {
    return (
      <div className="mx-auto max-w-lg px-6 py-12">
        <div className="rounded-xl border border-separator bg-overlay p-6 shadow-xs">
          <h1 className="text-[16px] font-semibold text-foreground">
            Provisional issue not found
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-muted">
            This offline draft isn&apos;t in the local cache yet. Open the board
            while online first, or wait for sync to finish.
          </p>
        </div>
      </div>
    );
  }

  return (
    <IssueEditor
      canDelete
      cycles={[]}
      initialIssue={{
        id: issue.id,
        number: issue.number,
        title: issue.title,
        description: issue.description,
        status: issue.status,
        priority: issue.priority,
        assigneeId: issue.assigneeId,
        cycleId: issue.cycleId,
        revision: issue.revision,
      }}
      members={[]}
      teamId={teamId}
      teamSlug={params.teamSlug}
      tmpId={issue.id}
    />
  );
}
