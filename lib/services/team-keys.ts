import type { Prisma } from "@/lib/generated/prisma/client";

import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/errors";
import { deriveTeamKey } from "@/lib/team-key";

type Db = Prisma.TransactionClient | typeof prisma;

/**
 * Whether `key` is free in the workspace: no team uses it now and no team keeps it as an alias.
 * `exceptTeamId` lets a team re-take its own key or one of its own old keys.
 */
export async function isTeamKeyFree(
  db: Db,
  workspaceId: string,
  key: string,
  exceptTeamId?: string,
): Promise<boolean> {
  const [team, alias] = await Promise.all([
    db.team.findFirst({
      where: {
        workspaceId,
        key,
        ...(exceptTeamId ? { NOT: { id: exceptTeamId } } : {}),
      },
      select: { id: true },
    }),
    db.teamKeyAlias.findFirst({
      where: {
        workspaceId,
        key,
        ...(exceptTeamId ? { NOT: { teamId: exceptTeamId } } : {}),
      },
      select: { id: true },
    }),
  ]);

  return !team && !alias;
}

/**
 * The key a new team gets: derived from its slug, with a numeric suffix (`ACM`, `ACM2`, ...)
 * when another team of the workspace already holds it.
 */
export async function allocateTeamKey(
  db: Db,
  workspaceId: string | null,
  slug: string,
): Promise<string> {
  const base = deriveTeamKey(slug);

  // A team that opens its own workspace has nothing to clash with yet.
  if (!workspaceId) return base;

  let candidate = base;

  for (let n = 2; !(await isTeamKeyFree(db, workspaceId, candidate)); n += 1) {
    candidate = `${base}${n}`;
  }

  return candidate;
}

/**
 * Changes a team's key. The old key becomes an alias so links, commit messages and search that
 * use it keep resolving. Taking back one of the team's own old keys drops that alias.
 */
export async function changeTeamKey(
  db: Prisma.TransactionClient,
  team: { id: string; workspaceId: string; key: string | null },
  nextKey: string,
): Promise<boolean> {
  if (team.key === nextKey) return false;

  if (!(await isTeamKeyFree(db, team.workspaceId, nextKey, team.id))) {
    throw new AuthError(
      `The key ${nextKey} is already used in this workspace`,
      "CONFLICT",
      409,
    );
  }

  await db.teamKeyAlias.deleteMany({
    where: { workspaceId: team.workspaceId, key: nextKey, teamId: team.id },
  });
  if (team.key) {
    await db.teamKeyAlias.upsert({
      where: {
        workspaceId_key: { workspaceId: team.workspaceId, key: team.key },
      },
      create: {
        teamId: team.id,
        workspaceId: team.workspaceId,
        key: team.key,
      },
      update: { teamId: team.id },
    });
  }
  await db.team.update({ where: { id: team.id }, data: { key: nextKey } });

  return true;
}

/** Every key a team answers to: its current key, then its old ones. */
export async function teamKeysFor(
  teamId: string,
  currentKey: string,
): Promise<string[]> {
  const aliases = await prisma.teamKeyAlias.findMany({
    where: { teamId },
    select: { key: true },
    orderBy: { createdAt: "desc" },
  });

  return [currentKey, ...aliases.map((alias) => alias.key)];
}

/**
 * The team's current key and every key it answers to, looked up by id. `slug` is only the
 * fallback for a team row that somehow has no stored key.
 */
export async function resolveTeamKeys(
  teamId: string,
  slug: string,
): Promise<{ key: string; keys: string[] }> {
  const team = await prisma.team.findUnique({
    where: { id: teamId },
    select: { key: true, keyAliases: { select: { key: true } } },
  });
  const key = team?.key || deriveTeamKey(slug);

  return { key, keys: [key, ...(team?.keyAliases ?? []).map((a) => a.key)] };
}

/** The team in `workspaceId` that uses `key` now or used it before. */
export async function findTeamByKey(workspaceId: string, key: string) {
  const upper = key.toUpperCase();
  const team = await prisma.team.findFirst({
    where: { workspaceId, key: upper },
  });

  if (team) return team;
  const alias = await prisma.teamKeyAlias.findFirst({
    where: { workspaceId, key: upper },
    include: { team: true },
  });

  return alias?.team ?? null;
}
