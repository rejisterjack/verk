import { cache } from "react";

import type { Role } from "@/lib/generated/prisma/client";

import {
  canonicalUrlFor,
  idCandidates,
  isAccountSettings,
  type LegacyRoute,
  type LinearShape,
  parseIdentifier,
  settingsPath,
} from "@/lib/canonical-urls";
import { prisma } from "@/lib/db";
import { movedIssueDestination } from "./issue-move";
import {
  cyclePath,
  documentPath,
  inboxPath,
  initiativesPath,
  issuePath,
  myIssuesPath,
  projectPath,
  projectsPath,
  savedViewPath,
  teamViewPath,
} from "@/lib/linear-urls";
import { crosswalkTarget } from "@/lib/import/crosswalk";
import {
  accessForWorkspace,
  grantOn,
  issueScope,
  workspaceIssueScope,
  workspaceRoleOf,
  type EffectiveAccess,
} from "@/lib/services/effective-access";
import { firstTeamForUser } from "@/lib/services/linear-urls";
import { findTeamByKey } from "@/lib/services/team-keys";
import { resolveTeamKey } from "@/lib/team-key";

/**
 * Who may follow a link, and where it really goes (D12). Every Linear-shaped URL is answered
 * from here: a team by current or old key, an issue by identifier, by the id Linear gave it or
 * by a Verk id, a project, cycle, document or view by Verk id or by the id Linear gave it.
 *
 * Nothing here reveals a resource the actor cannot read: an unknown workspace, an unknown key,
 * a source id nothing maps, a team the actor is not on and an issue they may not see all answer
 * `null`, and no result carries a title — only where to go. Access comes from the one policy in
 * `effective-access.ts`; a scope is never derived from a membership here.
 */

export type ResolvedTeam = {
  id: string;
  slug: string;
  key: string;
  workspaceId: string;
  role: Role;
};

const workspaceBySlug = cache(async (slug: string) =>
  prisma.workspace.findUnique({ where: { slug }, select: { id: true } }),
);

/** The actor's access to the workspace a Linear-shaped URL names, or null when there is none. */
export const workspaceAccessBySlug = cache(
  async (
    workspaceSlug: string,
    userId: string,
  ): Promise<{ workspaceId: string; access: EffectiveAccess } | null> => {
    const workspace = await workspaceBySlug(workspaceSlug);

    if (!workspace) return null;

    return {
      workspaceId: workspace.id,
      access: await accessForWorkspace(workspace.id, userId),
    };
  },
);

/** The first team of the workspace the actor may open (oldest membership), or null. */
export function entryTeam(
  workspaceSlug: string,
  userId: string,
  membersOnly = false,
) {
  return firstTeamForUser(workspaceSlug, userId, membersOnly);
}

/** A team the actor is on, by current or old key, or null for anything else. */
export async function resolveTeam(
  workspaceSlug: string,
  teamKey: string,
  userId: string,
): Promise<ResolvedTeam | null> {
  const workspace = await workspaceBySlug(workspaceSlug);

  if (!workspace) return null;

  const team = await findTeamByKey(workspace.id, teamKey);

  if (!team) return null;

  const access = await accessForWorkspace(workspace.id, userId);
  const grant = grantOn(access, team.id);

  if (!grant) return null;

  return {
    id: team.id,
    slug: team.slug,
    key: resolveTeamKey(team),
    workspaceId: workspace.id,
    role: grant.role,
  };
}

/** An issue the actor may read, as the page needs to open it. No title travels with it. */
export type ResolvedIssue = { teamSlug: string; number: number };

/**
 * `/{workspace}/issue/KEY-123`: by identifier, where the key may be an old one; by the id
 * Linear gave the issue, through the crosswalk; or by a Verk id. A restricted issue the actor
 * is not a reader of is as missing as one that does not exist.
 */
export async function resolveIssue(
  workspaceSlug: string,
  identifier: string,
  userId: string,
): Promise<ResolvedIssue | null> {
  const parsed = parseIdentifier(identifier);

  if (parsed) {
    const team = await resolveTeam(workspaceSlug, parsed.key, userId);

    if (!team) return null;

    const access = await accessForWorkspace(team.workspaceId, userId);
    const issue = await prisma.issue.findFirst({
      where: {
        teamId: team.id,
        number: parsed.number,
        ...(issueScope(grantOn(access, team.id)) ?? {}),
      },
      select: { number: true },
    });

    return issue ? { teamSlug: team.slug, number: issue.number }
      : movedIssueDestination(team.id, parsed.number, userId);
  }

  const candidates = idCandidates(identifier);

  if (!candidates.length) return null;

  const workspace = await workspaceAccessBySlug(workspaceSlug, userId);

  // No team in the workspace: nothing to read, and an empty scope is not a where to send.
  if (!workspace || !workspace.access.memberTeamIds.length) return null;

  const scope = workspaceIssueScope(workspace.access);
  const direct = await prisma.issue.findFirst({
    where: { id: { in: candidates }, ...scope },
    select: { team: { select: { slug: true } }, number: true },
  });

  if (direct) return { teamSlug: direct.team.slug, number: direct.number };

  const mapped = await crosswalkTargetFor(
    workspace.workspaceId,
    ["issueUuid", "issue"],
    candidates,
  );

  if (!mapped) return null;

  const imported = await prisma.issue.findFirst({
    where: { id: mapped, ...scope },
    select: { team: { select: { slug: true } }, number: true },
  });

  return imported
    ? { teamSlug: imported.team.slug, number: imported.number }
    : null;
}

/**
 * What the import made of a source record, whatever the source, read through the crosswalk's
 * own reader so a stale mapping is dropped the way `crosswalkTarget` drops one.
 */
async function crosswalkTargetFor(
  workspaceId: string,
  resourceTypes: string[],
  sourceIds: string[],
): Promise<string | null> {
  if (!sourceIds.length) return null;

  const rows = await prisma.sourceMapping.findMany({
    where: {
      workspaceId,
      resourceType: { in: resourceTypes },
      sourceId: { in: sourceIds },
    },
    select: { source: true, resourceType: true, sourceId: true },
    orderBy: { updatedAt: "desc" },
  });

  for (const row of rows) {
    const target = await crosswalkTarget({
      workspaceId,
      source: row.source,
      resourceType: row.resourceType,
      sourceId: row.sourceId,
    });

    if (target) return target;
  }

  return null;
}

/** A row on a team the actor may open it from. No title leaves except to build a URL with. */
export type ResolvedRow = { teamSlug: string; id: string; name: string };

/** A project the actor may read from at least one team that owns or contributes to it. */
export async function resolveProject(
  workspaceSlug: string,
  segment: string,
  userId: string,
): Promise<ResolvedRow | null> {
  const candidates = idCandidates(segment);

  if (!candidates.length) return null;

  const workspace = await workspaceAccessBySlug(workspaceSlug, userId);

  if (!workspace) return null;

  const { access, workspaceId } = workspace;
  const find = (ids: string[]) =>
    prisma.project.findFirst({
      where: { id: { in: ids }, team: { workspaceId } },
      select: {
        id: true,
        name: true,
        teamId: true,
        contributors: { select: { teamId: true } },
      },
    });
  let project = await find(candidates);

  if (!project) {
    const mapped = await crosswalkTargetFor(
      workspaceId,
      ["project"],
      candidates,
    );

    if (mapped) project = await find([mapped]);
  }

  if (!project) return null;

  const linked = [
    project.teamId,
    ...project.contributors.map((row) => row.teamId),
  ];

  for (const teamId of access.memberTeamIds) {
    if (!linked.includes(teamId)) continue;

    const grant = grantOn(access, teamId);

    // A guest limited to projects sees this one only when it is one of theirs.
    if (
      grant?.role === "GUEST" &&
      grant.guestProjectIds.length &&
      !grant.guestProjectIds.includes(project.id)
    ) {
      continue;
    }

    return openFrom(access, teamId, project.id, project.name);
  }

  return null;
}

/** A cycle, a document or a saved view on a team the actor is on, by Verk id or source id. */
async function resolveTeamRow(
  workspaceSlug: string,
  segment: string,
  userId: string,
  kind: "cycle" | "document" | "view",
): Promise<ResolvedRow | null> {
  const candidates = idCandidates(segment);

  if (!candidates.length) return null;

  const workspace = await workspaceAccessBySlug(workspaceSlug, userId);

  if (!workspace) return null;

  const { workspaceId } = workspace;
  // Every kind comes back as the same shape: where it is, what it is called, and for a view
  // whether this actor may open it at all.
  const find = async (ids: string[]) => {
    if (kind === "cycle") {
      const row = await prisma.cycle.findFirst({
        where: { id: { in: ids }, team: { workspaceId } },
        select: { id: true, name: true, teamId: true },
      });

      return row ? { id: row.id, name: row.name, teamId: row.teamId } : null;
    }
    if (kind === "document") {
      const row = await prisma.document.findFirst({
        where: { id: { in: ids }, team: { workspaceId } },
        select: { id: true, title: true, teamId: true },
      });

      return row ? { id: row.id, name: row.title, teamId: row.teamId } : null;
    }

    const row = await prisma.savedView.findFirst({
      where: { id: { in: ids }, team: { workspaceId } },
      select: {
        id: true,
        name: true,
        teamId: true,
        shared: true,
        ownerId: true,
      },
    });

    return row && (row.shared || row.ownerId === userId)
      ? { id: row.id, name: row.name, teamId: row.teamId }
      : null;
  };
  const mapped = await crosswalkTargetFor(workspaceId, [kind], candidates);
  const row =
    (await find(candidates)) ?? (mapped ? await find([mapped]) : null);

  if (!row) return null;

  return openFrom(workspace.access, row.teamId, row.id, row.name);
}

async function openFrom(
  access: EffectiveAccess,
  teamId: string,
  id: string,
  name: string,
): Promise<ResolvedRow | null> {
  if (!grantOn(access, teamId)) return null;

  const team = await prisma.team.findUnique({
    where: { id: teamId },
    select: { slug: true },
  });

  return team ? { teamSlug: team.slug, id, name } : null;
}

export const resolveCycle = (
  workspaceSlug: string,
  segment: string,
  userId: string,
) => resolveTeamRow(workspaceSlug, segment, userId, "cycle");

export const resolveDocument = (
  workspaceSlug: string,
  segment: string,
  userId: string,
) => resolveTeamRow(workspaceSlug, segment, userId, "document");

export const resolveView = (
  workspaceSlug: string,
  segment: string,
  userId: string,
) => resolveTeamRow(workspaceSlug, segment, userId, "view");

/**
 * The canonical URL a legacy `/t/…` deep link goes to once canonical redirects are on, or
 * null when the route has none, the row is gone or the actor may not read it — in which case
 * the legacy page answers exactly as before.
 */
export async function canonicalUrlForLegacy(
  route: LegacyRoute,
  userId: string,
): Promise<string | null> {
  const team = await prisma.team.findUnique({
    where: { slug: route.teamSlug },
    select: {
      id: true,
      key: true,
      workspaceId: true,
      workspace: { select: { slug: true } },
    },
  });

  if (!team?.workspace) return null;

  const access = await accessForWorkspace(team.workspaceId, userId);

  if (!grantOn(access, team.id)) return null;

  if (route.kind === "issue") {
    const issue = await prisma.issue.findFirst({
      where: {
        teamId: team.id,
        number: route.number,
        ...(issueScope(grantOn(access, team.id)) ?? {}),
      },
      select: { id: true },
    });

    return issue
      ? canonicalUrlFor(route, {
          kind: "issue",
          workspaceSlug: team.workspace.slug,
          teamKey: resolveTeamKey({ slug: route.teamSlug, key: team.key }),
        })
      : null;
  }

  const found = await rowByName(team.id, route.kind, route.id);

  return found
    ? canonicalUrlFor(route, {
        kind: "row",
        workspaceSlug: team.workspace.slug,
        name: found,
      })
    : null;
}

/** The name of a project, cycle, document or view of a team, when it is there. */
async function rowByName(
  teamId: string,
  kind: LegacyRoute["kind"],
  id: string,
): Promise<string | null> {
  if (kind === "project") {
    return (
      (
        await prisma.project.findFirst({
          where: { id, teamId },
          select: { name: true },
        })
      )?.name ?? null
    );
  }
  if (kind === "cycle") {
    return (
      (
        await prisma.cycle.findFirst({
          where: { id, teamId },
          select: { name: true },
        })
      )?.name ?? null
    );
  }
  if (kind === "document") {
    return (
      (
        await prisma.document.findFirst({
          where: { id, teamId },
          select: { title: true },
        })
      )?.title ?? null
    );
  }
  if (kind === "view") {
    return (
      (
        await prisma.savedView.findFirst({
          where: { id, teamId },
          select: { name: true },
        })
      )?.name ?? null
    );
  }

  return null;
}

/** Team settings pages only an admin may open; everyone else gets the page's own 404. */
const TEAM_ADMIN_PAGES = new Set([
  "workflow",
  "audit",
  "webhooks",
  "automations",
]);

/** Linear's `settings/workspace/…` pages onto a team's settings page of the same name. */
const WORKSPACE_TEAM_PAGES = new Map([
  ["labels", "labels"],
  ["import", "import"],
  ["export", "export"],
  ["api", "api"],
  ["webhooks", "webhooks"],
  ["audit", "audit"],
  ["templates", "templates"],
  ["notifications", "notifications"],
]);

export type SettingsDestination =
  { status: "ok"; href: string } | { status: "forbidden" };

async function administersTeam(
  teamId: string,
  userId: string,
): Promise<boolean> {
  const role = (
    await prisma.membership.findUnique({
      where: { userId_teamId: { userId, teamId } },
      select: { role: true },
    })
  )?.role;

  return role === "ADMIN" || role === "OWNER";
}

/**
 * `/{workspace}/settings/…`: account pages open `/account`; `settings/teams/KEY/…` opens that
 * team's page when the actor's role there allows it; `settings/workspace/…` needs the workspace
 * seat an admin holds; anything else opens the first team's page of the same name, with the
 * same role check the page itself makes. `/account` and the workspace page take `?team=` so
 * their back link lands somewhere reachable.
 */
export async function settingsDestination(
  workspaceSlug: string,
  rest: string[] | undefined,
  userId: string,
): Promise<SettingsDestination> {
  const segments = (rest ?? []).filter(Boolean);

  if (isAccountSettings(segments)) {
    const team = await entryTeam(workspaceSlug, userId);

    return {
      status: "ok",
      href: team
        ? `/account?team=${encodeURIComponent(team.slug)}`
        : "/account",
    };
  }

  if (segments[0]?.toLowerCase() === "teams" && segments[1]) {
    const team = await resolveTeam(workspaceSlug, segments[1], userId);

    if (!team) return { status: "forbidden" };
    if (
      TEAM_ADMIN_PAGES.has((segments[2] ?? "").toLowerCase()) &&
      !(await administersTeam(team.id, userId))
    ) {
      return { status: "forbidden" };
    }

    return { status: "ok", href: settingsPath(team.slug, segments.slice(2)) };
  }

  if (segments[0]?.toLowerCase() === "workspace") {
    const workspace = await workspaceAccessBySlug(workspaceSlug, userId);

    if (!workspace) return { status: "forbidden" };

    const role = await workspaceRoleOf(workspace.workspaceId, userId);

    if (role !== "ADMIN" && role !== "OWNER") return { status: "forbidden" };

    const page = (segments[1] ?? "").toLowerCase();
    const team = await entryTeam(workspaceSlug, userId, true);
    const teamPage = WORKSPACE_TEAM_PAGES.get(page);

    if (teamPage) {
      return team
        ? { status: "ok", href: settingsPath(team.slug, [teamPage]) }
        : { status: "forbidden" };
    }

    return {
      status: "ok",
      href: team
        ? `/w/${encodeURIComponent(workspaceSlug)}?team=${encodeURIComponent(team.slug)}`
        : `/w/${encodeURIComponent(workspaceSlug)}`,
    };
  }

  const team = await entryTeam(workspaceSlug, userId);

  if (!team) return { status: "forbidden" };

  const page = (segments[0] ?? "").toLowerCase();

  if (TEAM_ADMIN_PAGES.has(page) && !(await administersTeam(team.id, userId))) {
    return { status: "forbidden" };
  }

  return { status: "ok", href: settingsPath(team.slug, segments) };
}

export type ResolvedShape =
  { status: "ok"; path: string } | { status: "forbidden" };

/**
 * Where a Linear-shaped URL goes on the app's own pages, for the actor: the path a redirect
 * handler sends them to, or the one the proxy renders under the canonical address. `forbidden`
 * covers a missing workspace, an unknown key or id and a resource the actor may not read
 * alike, so the caller answers 404 without saying which it was.
 */
export async function resolveLinearShape(
  shape: LinearShape,
  userId: string,
): Promise<ResolvedShape> {
  switch (shape.kind) {
    case "issue": {
      const issue = await resolveIssue(
        shape.workspaceSlug,
        shape.identifier,
        userId,
      );

      return issue
        ? { status: "ok", path: issuePath(issue.teamSlug, issue.number) }
        : { status: "forbidden" };
    }
    case "team": {
      const team = await resolveTeam(
        shape.workspaceSlug,
        shape.teamKey,
        userId,
      );

      return team
        ? { status: "ok", path: teamViewPath(team.slug, shape.view) }
        : { status: "forbidden" };
    }
    case "inbox": {
      const team = await entryTeam(shape.workspaceSlug, userId, true);

      return team
        ? { status: "ok", path: inboxPath(team.slug) }
        : { status: "forbidden" };
    }
    case "my-issues": {
      const team = await entryTeam(shape.workspaceSlug, userId);

      return team
        ? { status: "ok", path: myIssuesPath(team.slug, shape.tab) }
        : { status: "forbidden" };
    }
    case "project": {
      const row = await resolveProject(
        shape.workspaceSlug,
        shape.segment,
        userId,
      );

      return row
        ? { status: "ok", path: projectPath(row.teamSlug, row.id) }
        : { status: "forbidden" };
    }
    case "cycle": {
      const row = await resolveCycle(
        shape.workspaceSlug,
        shape.segment,
        userId,
      );

      return row
        ? { status: "ok", path: cyclePath(row.teamSlug, row.id) }
        : { status: "forbidden" };
    }
    case "view": {
      const row = await resolveView(shape.workspaceSlug, shape.segment, userId);

      return row
        ? { status: "ok", path: savedViewPath(row.teamSlug, row.id) }
        : { status: "forbidden" };
    }
    case "document": {
      const row = await resolveDocument(
        shape.workspaceSlug,
        shape.segment,
        userId,
      );

      return row
        ? { status: "ok", path: documentPath(row.teamSlug, row.id) }
        : { status: "forbidden" };
    }
    case "settings": {
      const target = await settingsDestination(
        shape.workspaceSlug,
        shape.rest,
        userId,
      );

      return target.status === "ok"
        ? { status: "ok", path: target.href }
        : { status: "forbidden" };
    }
    case "initiatives":
    case "initiative": {
      const team = await entryTeam(shape.workspaceSlug, userId);

      return team
        ? { status: "ok", path: initiativesPath(team.slug) }
        : { status: "forbidden" };
    }
    case "projects": {
      const team = await entryTeam(shape.workspaceSlug, userId);

      return team
        ? { status: "ok", path: projectsPath(team.slug) }
        : { status: "forbidden" };
    }
  }
}
