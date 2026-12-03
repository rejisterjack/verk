import NextLink from "next/link";
import { notFound } from "next/navigation";

import { DraftsList, type DraftLookups } from "@/components/drafts-list";
import { ViewToolbar } from "@/components/page-header";
import { MAX_DRAFTS_PER_USER } from "@/lib/drafts";
import { requireTeamBySlug } from "@/lib/rbac";
import * as cyclesService from "@/lib/services/cycles";
import { listDrafts } from "@/lib/services/drafts";
import * as labelsService from "@/lib/services/labels";
import * as membersService from "@/lib/services/members";
import * as projectsService from "@/lib/services/projects";

export default async function DraftsPage({
  params,
}: {
  params: Promise<{ teamSlug: string }>;
}) {
  const { teamSlug } = await params;
  let teamCtx;

  try {
    teamCtx = await requireTeamBySlug(teamSlug, "MEMBER");
  } catch {
    notFound();
  }

  const teamId = teamCtx.team.id;
  const userId = teamCtx.user.id!;

  const [drafts, labels, projects, cycles, members] = await Promise.all([
    listDrafts(teamId, userId),
    labelsService.listLabels(teamId),
    projectsService.listProjects(teamId, userId),
    cyclesService.listCycles(teamId),
    membersService.listMembers(teamId),
  ]);

  const lookups: DraftLookups = {
    labels: Object.fromEntries(
      labels.map((label) => [
        label.id,
        { name: label.name, color: label.color },
      ]),
    ),
    projects: Object.fromEntries(
      projects.map((project) => [project.id, project.name]),
    ),
    cycles: Object.fromEntries(cycles.map((cycle) => [cycle.id, cycle.name])),
    members: Object.fromEntries(
      members.map((member) => [
        member.user.id,
        member.user.name ?? member.user.email,
      ]),
    ),
  };

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      <ViewToolbar
        actions={
          <NextLink
            className="inline-flex h-7 items-center rounded-md border border-separator bg-surface px-2.5 text-[12px] font-medium text-foreground transition-colors hover:bg-default"
            href={`/t/${teamSlug}/issues`}
          >
            Issues →
          </NextLink>
        }
        description="Unfinished issues saved privately to your account until you publish them."
        title="Drafts"
        titleAdornment={
          <span className="rounded-full border border-separator bg-surface px-2 py-0.5 text-[11px] font-medium tabular-nums text-muted">
            {drafts.length} / {MAX_DRAFTS_PER_USER}
          </span>
        }
      />
      <DraftsList
        drafts={drafts.map((draft) => ({
          id: draft.id,
          title: draft.title,
          fields: draft.fields,
          updatedAt: draft.updatedAt.toISOString(),
        }))}
        lookups={lookups}
        teamSlug={teamSlug}
      />
    </div>
  );
}
