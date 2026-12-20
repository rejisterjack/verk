import { cache } from "react";

import type { Role } from "@/lib/generated/prisma/client";

import { z } from "zod";

import { type AuditEvent, recordAudit } from "@/lib/audit";
import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/errors";
import { assertRole } from "@/lib/roles";
import { teamWorkspaceId } from "@/lib/services/effective-access";
import {
  RETENTION_CLASSES,
  type RetentionClass,
  retentionPolicy,
} from "@/lib/services/retention";

/**
 * Operator controls, one set per workspace. They are reversible by design: holding work back
 * delays it, it never drops it, and nothing here is a migration. No row means everything is on.
 *
 * Work is divided into classes. An event handler and a queued job each belong to exactly one,
 * and the dispatcher and the job runner ask here before running it. See docs/operations.md.
 */
export const WORKER_CLASSES = [
  /** Webhooks, Slack, chat and mail gateways, and writes to a provider. */
  "integrations",
  /** Notifications to people, in the app and by mail. */
  "notifications",
  /** Rules that change issues and other records in response to events. */
  "automations",
  "search",
  "import",
  "export",
  /** Scheduled upkeep: snapshots, reminders, retention. */
  "maintenance",
] as const;

export type WorkerClass = (typeof WORKER_CLASSES)[number];

/** The classes that leave the workspace: held when outbound effects are stopped. */
const OUTBOUND: ReadonlySet<WorkerClass> = new Set<WorkerClass>([
  "integrations",
  "notifications",
]);

export type WorkspaceControls = {
  workspaceId: string;
  outboundEffects: boolean;
  paused: ReadonlySet<string>;
  flags: Readonly<Record<string, boolean>>;
  /** Days per class where the workspace has its own policy. */
  retention: Readonly<Record<string, number>>;
  /** Set in the future while a rehearsal, a cutover or a rollback must find everything in place. */
  recoveryHoldUntil: Date | null;
  revision: number;
};

const EVERYTHING_ON = (workspaceId: string): WorkspaceControls => ({
  workspaceId,
  outboundEffects: true,
  paused: new Set(),
  flags: {},
  retention: {},
  recoveryHoldUntil: null,
  revision: 0,
});

const flagsOf = (value: unknown): Record<string, boolean> =>
  value && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(
        Object.entries(value).filter(
          (entry): entry is [string, boolean] => typeof entry[1] === "boolean",
        ),
      )
    : {};

/** A number kept under `name` in a JSON column, or null. */
function flagsOfNumber(value: unknown, name: string): number | null {
  const held =
    value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)[name]
      : undefined;

  return typeof held === "number" && Number.isFinite(held) ? held : null;
}

/** Whether a write that asks for the Triage state may have it. */
const loaded = cache(async (workspaceId: string): Promise<WorkspaceControls> => {
  const row = await prisma.workspaceControl.findUnique({ where: { workspaceId } });

  // `VERK_OUTBOUND_EFFECTS=0` stops every workspace at once, whatever its own control says.
  const stoppedEverywhere = process.env.VERK_OUTBOUND_EFFECTS === "0";

  if (!row)
    return stoppedEverywhere
      ? { ...EVERYTHING_ON(workspaceId), outboundEffects: false }
      : EVERYTHING_ON(workspaceId);
  return {
    workspaceId,
    outboundEffects: row.outboundEffects && !stoppedEverywhere,
    paused: new Set(row.pausedWorkers),
    flags: flagsOf(row.flags),
    retention: retentionPolicy(row.retention),
    recoveryHoldUntil: row.recoveryHoldUntil,
    revision: row.revision,
  };
});

export async function controlsForWorkspace(
  workspaceId: string,
): Promise<WorkspaceControls> {
  return loaded(workspaceId);
}

/**
 * The controls of the workspace a team belongs to. A team that no longer exists has none, so
 * work about it is held rather than run unchecked.
 */
export async function controlsForTeam(
  teamId: string | null | undefined,
): Promise<WorkspaceControls> {
  if (!teamId) return EVERYTHING_ON("");
  try {
    return await loaded(await teamWorkspaceId(teamId));
  } catch {
    return EVERYTHING_ON("");
  }
}

/** Whether work of this class may run under these controls. */
export function workerRunning(
  controls: WorkspaceControls,
  worker: WorkerClass,
): boolean {
  if (controls.paused.has(worker)) return false;
  return controls.outboundEffects || !OUTBOUND.has(worker);
}

/** Why work of this class is held, or null when it may run. */
export function workerHeldBy(
  controls: WorkspaceControls,
  worker: WorkerClass,
): "paused" | "outbound-effects-off" | null {
  if (controls.paused.has(worker)) return "paused";
  if (!controls.outboundEffects && OUTBOUND.has(worker)) return "outbound-effects-off";
  return null;
}

/** The class a queued job belongs to, read from its kind. */
export function jobWorkerClass(kind: string): WorkerClass {
  if (kind.startsWith("webhook.")) return "integrations";
  if (kind === "issue.remind" || kind === "knowledge.review_reminders")
    return "notifications";
  if (kind.startsWith("search.")) return "search";
  if (kind.startsWith("import.")) return "import";
  if (kind.startsWith("export.")) return "export";
  if (kind.startsWith("automation.")) return "automations";
  return "maintenance";
}

/** Why a job of this kind is held by the deployment alone, whatever a workspace's control says. */
export function jobWorkerHeldEverywhere(
  kind: string,
): "outbound-effects-off" | null {
  return process.env.VERK_OUTBOUND_EFFECTS === "0" &&
    OUTBOUND.has(jobWorkerClass(kind))
    ? "outbound-effects-off"
    : null;
}

/**
 * A workspace's own setting for a release flag. Undefined means the workspace has no opinion
 * and the environment's flag decides.
 */
export function workspaceFlag(
  controls: WorkspaceControls,
  name: string,
): boolean | undefined {
  return controls.flags[name];
}

const patchSchema = z
  .object({
    pausedWorkers: z.array(z.enum(WORKER_CLASSES)).max(WORKER_CLASSES.length).optional(),
    outboundEffects: z.boolean().optional(),
    /** Merged over the flags already set; a name set to its environment value can be dropped. */
    flags: z
      .record(
        z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/),
        z.boolean().nullable(),
      )
      .optional(),
    reason: z.string().trim().max(280).optional(),
    /** Days to keep a class of record; `null` returns the class to its default. Merged over what is set. */
    retention: z
      .record(z.enum(RETENTION_CLASSES), z.number().int().min(1).max(3650).nullable())
      .optional(),
    /** While set in the future, no retention sweep touches this workspace. `null` releases it. */
    recoveryHoldUntil: z.coerce.date().nullable().optional(),
  })
  .refine(
    (patch) =>
      patch.pausedWorkers !== undefined ||
      patch.outboundEffects !== undefined ||
      patch.flags !== undefined ||
      patch.retention !== undefined ||
      patch.recoveryHoldUntil !== undefined,
    { message: "Nothing to change" },
  );

/**
 * Change a workspace's controls. Workspace admins only. Every change bumps the revision and
 * leaves an audit entry, so who held what, and why, can be read back.
 */
export async function setWorkspaceControls(
  teamId: string,
  input: unknown,
  actor: { userId: string; role: Role },
) {
  assertRole(actor.role, "ADMIN");
  const patch = patchSchema.parse(input);
  const workspaceId = await teamWorkspaceId(teamId);
  const row = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Workspace" WHERE id=${workspaceId} FOR UPDATE`;
    const current =
      (await tx.workspaceControl.findUnique({ where: { workspaceId } })) ??
      null;
    const flags = { ...flagsOf(current?.flags) };

    for (const [name, value] of Object.entries(patch.flags ?? {})) {
      if (value === null) delete flags[name];
      else flags[name] = value;
    }
    const retention: Record<string, number> = {};

    for (const name of RETENTION_CLASSES) {
      const days = flagsOfNumber(current?.retention, name);

      if (days !== null) retention[name] = days;
    }
    for (const [name, value] of Object.entries(patch.retention ?? {})) {
      if (value === null) delete retention[name];
      else retention[name] = value;
    }
    const data = {
      ...(patch.pausedWorkers !== undefined
        ? { pausedWorkers: [...new Set(patch.pausedWorkers)] }
        : {}),
      ...(patch.outboundEffects !== undefined
        ? { outboundEffects: patch.outboundEffects }
        : {}),
      ...(patch.flags !== undefined ? { flags } : {}),
      ...(patch.retention !== undefined ? { retention } : {}),
      ...(patch.recoveryHoldUntil !== undefined
        ? { recoveryHoldUntil: patch.recoveryHoldUntil }
        : {}),
      ...(patch.reason !== undefined ? { reason: patch.reason } : {}),
      updatedById: actor.userId,
      revision: { increment: 1 },
    };

    return current
      ? tx.workspaceControl.update({ where: { workspaceId }, data })
      : tx.workspaceControl.create({
          data: {
            workspaceId,
            ...(patch.pausedWorkers !== undefined
              ? { pausedWorkers: [...new Set(patch.pausedWorkers)] }
              : {}),
            ...(patch.outboundEffects !== undefined
              ? { outboundEffects: patch.outboundEffects }
              : {}),
            ...(patch.flags !== undefined ? { flags } : {}),
            ...(patch.retention !== undefined ? { retention } : {}),
            ...(patch.recoveryHoldUntil !== undefined
              ? { recoveryHoldUntil: patch.recoveryHoldUntil }
              : {}),
            ...(patch.reason !== undefined ? { reason: patch.reason } : {}),
            updatedById: actor.userId,
            revision: 1,
          },
        });
  });
  const changed = Object.keys(patch).filter((key) => key !== "reason");

  await recordAudit({
    teamId,
    actor: { id: actor.userId } as AuditEvent["actor"],
    action: "workspace.controls_changed",
    targetType: "workspace",
    targetId: workspaceId,
    summary: `Changed workspace controls: ${changed.join(", ")}`,
    metadata: {
      fields: changed.join(","),
      revision: row.revision,
      ...(patch.reason ? { reason: patch.reason } : {}),
    },
  });
  return row;
}

/** The controls as the system page and the diagnostics route show them. */
export async function workspaceControlsView(teamId: string) {
  const [controls, row] = await Promise.all([
    controlsForTeam(teamId),
    prisma.workspaceControl.findUnique({
      where: { workspaceId: await teamWorkspaceId(teamId) },
      select: {
        reason: true,
        updatedById: true,
        updatedAt: true,
        retention: true,
        recoveryHoldUntil: true,
      },
    }),
  ]);

  return {
    revision: controls.revision,
    outboundEffects: controls.outboundEffects,
    pausedWorkers: [...controls.paused].sort(),
    flags: { ...controls.flags },
    ...(row
      ? {
          retention: row.retention as Record<string, number> | null,
          recoveryHoldUntil: row.recoveryHoldUntil?.toISOString() ?? null,
        }
      : {}),
    classes: WORKER_CLASSES.map((worker) => ({
      worker,
      running: workerRunning(controls, worker),
      heldBy: workerHeldBy(controls, worker),
    })),
    ...(row
      ? {
          reason: row.reason,
          updatedById: row.updatedById,
          updatedAt: row.updatedAt.toISOString(),
        }
      : {}),
  };
}
