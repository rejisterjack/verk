import { isDeepStrictEqual } from "node:util";
import { storedMediaMatches } from "@/lib/import/stored-media";
import { importPreferences } from "@/lib/services/import-preferences";
import { reconcileInventory } from "@/lib/services/import-inventory";
import type {
  Estimate,
  Prisma,
  ImportRun,
  Priority,
  Role,
} from "@/lib/generated/prisma/client";

import { createHash, randomUUID } from "node:crypto";

import { nextLinearCursor } from "@/lib/import/linear-cursor";
import { prisma } from "@/lib/db";
import { AuthError, ConflictError } from "@/lib/errors";
import {
  crosswalkEntries,
  crosswalkKey,
  crosswalkSourceIds,
  crosswalkTarget,
  rememberCrosswalk,
  rememberCrosswalkMany,
} from "@/lib/import/crosswalk";
import { mapEstimate } from "@/lib/import/generic-csv";
import { preservedNumber, teamIdentifiers } from "@/lib/import/identify";
import {
  bringInlineMedia,
  inlineMedia,
  type ImportedMedia,
} from "@/lib/import/inline-media";
import {
  importBudget,
  discoverLinearTeam,
  fetchLinearIssuePage,
  fetchLinearIssueChildren,
  fetchLinearIssueRefs,
  fetchLinearWorkflowStates,
  LinearRateLimited,
  lookupLinearIssues,
  type LinearIssueFilter,
  type LinearChildKind,
  type LinearNode,
} from "@/lib/import/linear-pages";
import {
  rewriteSourceLinks,
  type SourceRecordKind,
} from "@/lib/import/rewrite";
import {
  fetchLinearFile,
  isLinearFile,
  linearFileName,
  type LinearAttachmentNode,
} from "@/lib/import/linear-files";
import {
  objectStorageConfigured,
  deleteObject,
  putObject,
  storageUnavailableMessage,
} from "@/lib/object-storage";
import {
  ESTIMATE_SCALES,
  normalizeScale,
  scaleValues,
} from "@/lib/estimate-points";
import { logger } from "@/lib/logger";
import { recordAudit } from "@/lib/audit";
import { runWithoutEffects } from "@/lib/services/event-handlers";
import {
  adapterVersions,
  unmappableOperations,
} from "@/lib/services/import-adapters";
import { assertRole } from "@/lib/rbac";
import {
  linearEmoji,
  type LinearReactionNode,
} from "@/lib/import/linear-reactions";
import { MAX_DISTINCT_EMOJI } from "@/lib/reactions";
import { emitDomainEvent } from "@/lib/services/domain-events";
import { teamWorkspaceId } from "@/lib/services/effective-access";
import { syncTriageState } from "@/lib/services/issue-state";
import {
  preflightCollections,
  type Preflight,
} from "@/lib/services/import-preflight";
import { importLinearStates, stateTypeOf } from "@/lib/services/import-states";
import {
  createImportedIssue,
  updateImportedIssue,
} from "@/lib/services/import-write";
import { linkKind, RELATION_TYPE } from "@/lib/services/import";
import {
  importLinearCycles,
  importLinearLabels,
  importLinearMembers,
  importLinearProjects,
  mappedId,
} from "@/lib/services/import-objects";
import {
  putIntegrationCredential,
  readIntegrationSecret,
} from "@/lib/services/integration-credentials";
import { enqueueJob } from "@/lib/services/jobs";
import * as relationsService from "@/lib/services/relations";
import { assertValidParent } from "@/lib/services/sub-issues";
import { getWorkflow, setDefaultIssueState } from "@/lib/services/workflow";
import { TYPE_TO_STATUS, defaultForType } from "@/lib/workflow";

/**
 * A Linear import runs as steps, each one short enough to finish inside a request or a job
 * (ADR 0022, work package 1.1). A step claims the run through a lease on `ImportRun`, does its
 * work for a few seconds, saves its stage and cursor, and returns. The settings page drives the
 * steps while somebody watches it; the job runner finishes a run nobody is watching. A step
 * never announces the rows it writes: issues come from `createImportedIssue`, comments and
 * links are written directly, and the run raises one `import.completed` event at the end.
 */
export const IMPORT_STAGES = [
  "plan",
  "users",
  "states",
  "labels",
  "cycles",
  "projects",
  "issues",
  "links",
  "templates",
  "views",
  "inventory",
  "reconcile",
  "done",
] as const;

export type ImportStage = (typeof IMPORT_STAGES)[number];

/** How long one step holds a run; a step that dies releases it when the lease runs out. */
const LEASE_MS = 2 * 60_000;
/** A step processes pages until this much time has passed, then returns. */
const STEP_BUDGET_MS = 6_000;
const MAX_FAILURES = 5;
const MAX_REPORTED_ERRORS = 50;
const LINKS_PER_STEP = 200;
const CREDENTIAL_PROVIDER = "linear-import";

const PRIORITY_BY_NUMBER: Record<number, Priority> = {
  0: "NONE",
  1: "URGENT",
  2: "HIGH",
  3: "MEDIUM",
  4: "LOW",
};

const credentialName = (runId: string) => `import-run:${runId}`;

type Counts = Record<string, number>;

type Plan = {
  manifest?: Awaited<ReturnType<typeof discoverLinearTeam>> & {
    generatedAt: string;
    destinationTeamId: string;
    version: number;
    /** What the key could read of each collection when the plan was made. */
    capabilities?: Record<string, string>;
  };
  issues: number;
  states: { name: string; type: string }[];
  issuesByState: Record<string, number>;
  creators: number;
  creatorsNotMembers: number;
  /** Who they are, when the source says. Nobody is invited for them (G04). */
  peopleNotMembers?: { name: string | null; email: string | null }[];
  existingIssues: number;
  importedEarlier: number;
  freshTeam: boolean;
  /** What the key could read of the source, checked before anything was brought over. */
  preflight?: Preflight;
};

/** How many identifiers of each kind the report names; the totals are counted whatever the number. */
const RECONCILE_EXAMPLES = 100;

/** What a run found when it checked its own work against the source, before it ended. */
type Reconciliation = {
  checkedAt: string;
  /** The issues Linear has for the team, archived ones included. */
  sourceIssues: number;
  /** Of those, the ones an import of this workspace brought over. */
  imported: number;
  missing: number;
  changed: number;
  /** Of the changed ones, those somebody also edited here: an admin decides each. */
  conflicts: number;
  gone: number;
  /** Of the gone ones, those the source moved to another team, and those it deleted. */
  moved: number;
  deleted: number;
  /** Changed or gone issues an admin already decided to keep as they are here. */
  acknowledged: number;
  /** Whether every issue was accounted for; never true when the check itself was cut short. */
  clean: boolean;
  /** The first identifiers of each kind, for a person to act on. */
  missingHere: string[];
  changedUpstream: string[];
  goneUpstream: string[];
};

type Report = {
  preflight?: Awaited<ReturnType<typeof preflightCollections>>;
  delta?: {
    checkpointId: string;
    since: string;
    teamId: string;
    organizationId: string;
  };
  dryRun?: boolean;
  teamKey?: string;
  errors?: string[];
  plan?: Plan;
  planDraft?: {
    source: Awaited<ReturnType<typeof discoverLinearTeam>>;
    byState: Record<string, number>;
    total: number;
    deltaPlanned?: number;
    creators: [string, { name: string | null; email: string | null }][];
  };
  statesCreated?: string[];
  triage?: boolean;
  inviteMembers?: boolean;
  lifecycleRules?: boolean;
  /** Said once: files stayed links because this deployment has no object storage. */
  filesNeedStorage?: boolean;
  /** Said once: pictures inside text stayed on Linear because there is no object storage. */
  inlineMediaNeedStorage?: boolean;
  /** Said once: some reactions stayed in Linear, for an emoji or a person this workspace lacks. */
  reactionsLeftBehind?: boolean;
  /** Which adapter versions carried the source's settings, templates, views and rules. */
  adapters?: Record<string, number>;
  /** The run's check of its own work against the source, before it ended. */
  inventory?: Record<
    string,
    {
      source: number;
      missing: number;
      changed: number;
      added: number;
      removed: number;
    }
  >;
  reconciliation?: Reconciliation;
};

type Outcome = {
  stage: ImportStage;
  status: "running" | "completed" | "partial" | "planned" | "failed";
  cursor?: string | null;
  error?: string;
};

/**
 * How a run that reached its last stage ends. Anything the report had to leave out makes it
 * `partial`: a run with gaps must never read as a clean import (G05).
 */
function finished(report: Report): Outcome {
  return {
    stage: "done",
    status: report.errors?.length ? "partial" : "completed",
  };
}

/** A stored JSON object as the type it was written as; anything else is an empty one. */
function jsonObject<T extends object>(value: unknown): T {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as T)
    : ({} as T);
}

type PendingException = {
  message: string;
  detail?: Record<string, string | number | boolean | null>;
};

const pendingExceptions = new WeakMap<Report, PendingException[]>();

async function saveExceptions(
  run: ImportRun,
  report: Report,
  db: Prisma.TransactionClient = prisma,
) {
  if (report.dryRun) return;
  const rows = pendingExceptions.get(report) ?? [];

  for (let i = 0; i < rows.length; i += 500) {
    await db.importException.createMany({
      data: rows.slice(i, i + 500).map((row) => ({
        runId: run.id,
        stage: run.stage,
        message: row.message,
        detail: row.detail ?? undefined,
        fingerprint: createHash("sha256")
          .update(run.stage + "\\n" + row.message)
          .digest("hex"),
      })),
      skipDuplicates: true,
    });
  }
  // Pending rows are keyed by this step’s in-memory report and released with it.
}

export async function listImportExceptions(
  teamId: string,
  runId: string,
  role: Role,
  page: number,
) {
  assertRole(role, "ADMIN");
  const status = (
    await prisma.importRun.findFirst({
      where: { id: runId, teamId },
      select: { status: true },
    })
  )?.status;

  const rows = await prisma.importException.findMany({
    where: { runId, run: { teamId } },
    select: {
      id: true,
      stage: true,
      message: true,
      revision: true,
      resolvedAt: true,
      replayRequestedAt: true,
      detail: true,
      reviews: { orderBy: { revision: "desc" }, take: 5 },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: 51,
    skip: page * 50,
  });
  const settled = ["partial", "failed", "completed", "planned", "cancelled"];

  return rows.map((row) => ({
    ...row,
    // An exception can be replayed when its run can be attempted again and nothing has
    // resolved it. A replay is the next attempt reading the same record, not a new import.
    replayable: !row.resolvedAt && Boolean(status && settled.includes(status)),
  }));
}

export async function reviewImportException(
  teamId: string,
  runId: string,
  role: Role,
  actorId: string,
  input: {
    id: string;
    revision: number;
    resolved: boolean;
    note: string;
    /** Ask for the record behind this exception to be read again on the next attempt. */
    replay?: boolean;
  },
) {
  assertRole(role, "ADMIN");
  const note = input.note.trim();
  if (
    !note ||
    note.length > 2000 ||
    !Number.isInteger(input.revision) ||
    input.revision < 0 ||
    typeof input.resolved !== "boolean" ||
    !input.id
  ) {
    throw new AuthError(
      "Enter a review note of up to 2,000 characters",
      "BAD_REQUEST",
      400,
    );
  }
  return prisma.$transaction(async (tx) => {
    const change = await tx.importException.updateMany({
      where: {
        id: input.id,
        revision: input.revision,
        runId,
        run: {
          teamId,
          status: { in: ["partial", "failed", "completed", "cancelled"] },
        },
        resolvedAt: input.resolved ? null : { not: null },
      },
      data: {
        revision: { increment: 1 },
        resolvedAt: input.resolved ? new Date() : null,
        ...(input.replay !== undefined
          ? { replayRequestedAt: input.replay ? new Date() : null }
          : {}),
      },
    });
    if (!change.count)
      throw new AuthError(
        "The report changed or is unavailable. Refresh before reviewing.",
        "CONFLICT",
        409,
      );
    return tx.importExceptionReview.create({
      data: {
        exceptionId: input.id,
        revision: input.revision + 1,
        reviewerId: actorId,
        resolved: input.resolved,
        // The review keeps the whole decision: why, whether to replay, and by whom.
        note: [note, input.replay === undefined ? null : input.replay ? "Replay requested" : "Replay withdrawn"]
          .filter(Boolean)
          .join(" · "),
      },
    });
  });
}

function pushError(
  report: Report,
  message: string,
  detail?: Record<string, string | number | boolean | null>,
) {
  const pending = pendingExceptions.get(report) ?? [];

  pending.push(detail ? { message, detail } : { message });
  pendingExceptions.set(report, pending);
  report.errors ??= [];
  if (report.errors.length < MAX_REPORTED_ERRORS) report.errors.push(message);
}

const date = (value: string | null | undefined) =>
  value ? new Date(value) : null;

export type ImportPhase =
  | "planned"
  | "running"
  | "paused"
  | "failed"
  | "partial"
  | "imported"
  | "reconciled"
  | "verified"
  | "approved"
  | "cancelled";

const NEXT_OPERATION: Record<ImportPhase, (run: ImportRun) => string> = {
  planned: () =>
    "The plan is queued. It reads the source and checks what the key can reach before anything is imported.",
  running: (run) =>
    `Running the ${run.stage} stage${run.cursor ? " from its saved position" : ""}.`,
  paused: (run) =>
    `Resume to continue from the ${run.stage} stage, or cancel the run.`,
  failed: (run) =>
    `Retry from the ${run.stage} stage with the key, or cancel the run.`,
  partial: () =>
    "Review the open exceptions, mark the ones to replay, then restart the run to take what was left out, or cancel it.",
  imported: () =>
    "The content is here, but the check against the source did not run. Reconcile before any cutover is judged.",
  reconciled: () =>
    "The check against the source found differences. Resolve them before a cutover is judged.",
  verified: () =>
    "The check against the source is clean. Judge the cutover against the checkpoint: a finished run approves nothing by itself.",
  approved: () =>
    "An admin approved the cutover on a checkpoint of this run.",
  cancelled: () => "Start a new run, or restart this one.",
};

/**
 * Where a run stands beyond its status. A completed run is `imported` until the check against
 * the source ran, `reconciled` when it ran with differences, and `verified` when it was clean.
 * `approved` is a person's decision on a checkpoint, never something a run becomes by finishing.
 */
function importPhase(status: string, report: Report, approved: boolean): ImportPhase {
  if (approved) return "approved";
  if (status !== "completed")
    return status === "queued" ? "planned" : (status as ImportPhase);
  const check = report.reconciliation;

  if (!check) return "imported";
  return check.clean ? "verified" : "reconciled";
}

/** A run as the settings page shows it: dates as ISO text, JSON as plain objects, its phase and what to do next. */
export function importRunView(
  run: ImportRun,
  options: { approved?: boolean } = {},
) {
  const report = { ...jsonObject<Report>(run.report) };
  delete report.planDraft;
  const phase = importPhase(run.status, report, Boolean(options.approved));

  return {
    phase,
    next: NEXT_OPERATION[phase](run),
    requestedById: run.requestedById,
    id: run.id,
    status: run.status,
    stage: run.stage,
    source: run.source,
    error: run.error,
    counts: jsonObject<Counts>(run.counts),
    report,
    createdAt: run.createdAt.toISOString(),
    startedAt: run.startedAt?.toISOString() ?? null,
    finishedAt: run.finishedAt?.toISOString() ?? null,
    resumeAt: !run.lockedBy ? (run.lockedAt?.toISOString() ?? null) : null,
  };
}

export type ImportRunView = ReturnType<typeof importRunView>;

/**
 * Starts a run. Only an admin may: the Linear key is kept, encrypted, until the run ends. The
 * key also decides which Linear team is read: the one given, else this team's own key, because
 * issue numbers are only kept when the identifiers carry a key of this team.
 */
export async function startImportRun(
  teamId: string,
  userId: string,
  role: Role,
  input: {
    apiKey: string;
    teamKey?: string;
    dryRun?: boolean;
    incremental?: boolean;
    /** Invite the Linear team's members who are not members here yet. */
    inviteMembers?: boolean;
    lifecycleRules?: boolean;
  },
) {
  assertRole(role, "ADMIN");
  const apiKey = input.apiKey.trim();

  if (!apiKey) {
    throw new AuthError("A Linear API key is required", "BAD_REQUEST", 400);
  }
  const team = await prisma.team.findUnique({
    where: { id: teamId },
    select: {
      workspaceId: true,
      key: true,
      slug: true,
      keyAliases: { select: { key: true } },
    },
  });

  if (!team?.workspaceId) {
    throw new AuthError("Team not found", "NOT_FOUND", 404);
  }
  const teamKey =
    (input.teamKey ?? "").trim().toUpperCase() ||
    teamIdentifiers(team)[0] ||
    "";

  if (!teamKey) {
    throw new AuthError(
      "Give this team an identifier before importing: the Linear team key must match it for issue numbers to be kept",
      "BAD_REQUEST",
      400,
    );
  }
  const workspaceId = team.workspaceId;
  let delta: Report["delta"];
  if (input.incremental) {
    const checkpoint = await prisma.importCheckpoint.findFirst({
      where: { teamId, workspaceId },
      orderBy: { checkedAt: "desc" },
    });
    const prior = checkpoint
      ? await prisma.importRun.findFirst({
          where: {
            id: checkpoint.runId,
            teamId,
            workspaceId,
            source: "linear-api",
            status: "completed",
          },
          select: { report: true, createdAt: true },
        })
      : null;
    const previous = jsonObject<Report>(prior?.report);
    const manifest = previous.plan?.manifest;
    if (
      !prior ||
      !checkpoint ||
      !manifest ||
      !previous.reconciliation?.clean ||
      manifest.team.key.toUpperCase() !== teamKey ||
      manifest.destinationTeamId !== teamId
    )
      throw new AuthError(
        "A clean full import of this Linear team is required first",
        "CONFLICT",
        409,
      );
    // Overlap the issue stream's own watermark, including changes made while its pages were
    // being copied; before checkpoints kept watermarks, the previous run's start stands in.
    const streams = jsonObject<Record<string, string>>(checkpoint.streams);
    const watermark = streams.issues
      ? new Date(streams.issues).getTime()
      : prior.createdAt.getTime();
    delta = {
      checkpointId: checkpoint.id,
      since: new Date(watermark - 5 * 60_000).toISOString(),
      teamId: manifest.team.id,
      organizationId: manifest.organization.id,
    };
  }
  const run = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Team" WHERE id=${teamId} FOR UPDATE`;
    const active = await tx.importRun.findFirst({
      where: {
        teamId,
        source: "linear-api",
        status: { in: ["running", "queued", "paused"] },
      },
      select: { id: true },
    });
    if (active)
      throw new AuthError(
        "Finish or cancel this team's existing Linear import first",
        "CONFLICT",
        409,
      );
    const row = await tx.importRun.create({
      data: {
        teamId,
        workspaceId: team.workspaceId,
        source: "linear-api",
        requestedById: userId,
        report: {
          dryRun: Boolean(input.dryRun),
          ...(delta ? { delta } : {}),
          teamKey,
          inviteMembers: Boolean(input.inviteMembers),
          lifecycleRules: Boolean(input.lifecycleRules),
          errors: [],
        },
      },
    });
    await putIntegrationCredential(
      workspaceId,
      userId,
      role,
      {
        provider: CREDENTIAL_PROVIDER,
        name: credentialName(row.id),
        secret: apiKey,
        teamId,
      },
      tx,
    );
    await enqueueJob(
      {
        kind: "import.run",
        payload: { runId: row.id },
        teamId,
        workspaceId: team.workspaceId,
        dedupeKey: `import:run:${row.id}:start`,
      },
      tx,
    );
    return row;
  });
  logger.info("import.started", {
    runId: run.id,
    teamId,
    dryRun: Boolean(input.dryRun),
  });

  return run;
}

export async function getImportRun(teamId: string, runId: string) {
  return prisma.importRun.findFirst({ where: { id: runId, teamId } });
}

export async function listImportRuns(teamId: string, take = 5) {
  return prisma.importRun.findMany({
    where: { teamId },
    orderBy: { createdAt: "desc" },
    take,
  });
}

/** The run's Linear key, gone for good. Called whenever a run ends. */
/** The points at which the team was known to match the system it came from, newest first. */
export async function listImportedAuthors(
  teamId: string,
  role: Role,
  page: number,
) {
  assertRole(role, "ADMIN");
  const team = await prisma.team.findUnique({
    where: { id: teamId },
    select: { workspaceId: true },
  });
  if (!team?.workspaceId) return { authors: [], more: false };
  const rows = await prisma.externalIdentity.findMany({
    where: {
      workspaceId: team.workspaceId,
      OR: [
        { issues: { some: { teamId } } },
        { comments: { some: { issue: { teamId } } } },
      ],
    },
    orderBy: [{ name: "asc" }, { id: "asc" }],
    skip: page * 25,
    take: 26,
    select: {
      id: true,
      name: true,
      email: true,
      source: true,
      sourceId: true,
      userId: true,
      matchedAt: true,
      account: { select: { id: true, name: true, email: true } },
      _count: {
        select: {
          issues: { where: { teamId } },
          comments: { where: { issue: { teamId } } },
        },
      },
    },
  });
  return { authors: rows.slice(0, 25), more: rows.length > 25 };
}

/**
 * The accounts an imported author can be matched to: active people who already hold a seat in
 * the workspace. Matching never seats anybody, so the list holds only those who are seated.
 */
export async function listMatchableAccounts(teamId: string, role: Role) {
  assertRole(role, "ADMIN");
  const team = await prisma.team.findUnique({
    where: { id: teamId },
    select: { workspaceId: true },
  });

  if (!team?.workspaceId) return [];
  return prisma.workspaceMember.findMany({
    where: { workspaceId: team.workspaceId, user: { disabled: false } },
    select: { role: true, user: { select: { id: true, name: true, email: true } } },
    orderBy: [{ user: { name: "asc" } }, { userId: "asc" }],
    take: 500,
  });
}

/**
 * Links a person the import named to a local account, or unlinks them. An admin does this on
 * purpose once they know who the person is. It attributes the person's imported history to
 * that account and nothing else: no membership, invitation or grant is created, on this team
 * or anywhere, and the account must already hold its own seat.
 */
export async function matchImportedAuthor(
  teamId: string,
  role: Role,
  actorId: string,
  input: { id: string; userId: string | null },
) {
  assertRole(role, "ADMIN");
  const team = await prisma.team.findUnique({
    where: { id: teamId },
    select: { workspaceId: true },
  });

  if (!team?.workspaceId)
    throw new AuthError("Team not found", "NOT_FOUND", 404);
  const workspaceId = team.workspaceId;
  const result = await prisma.$transaction(async (tx) => {
    const who = await tx.externalIdentity.findFirst({
      where: {
        id: input.id,
        workspaceId,
        OR: [
          { issues: { some: { teamId } } },
          { comments: { some: { issue: { teamId } } } },
        ],
      },
      select: { id: true, name: true, email: true, userId: true },
    });

    if (!who) throw new AuthError("Author not found", "NOT_FOUND", 404);
    let account: { id: string; name: string | null; email: string } | null = null;

    if (input.userId) {
      const found = await tx.user.findFirst({
        where: { id: input.userId, disabled: false },
        select: {
          id: true,
          name: true,
          email: true,
          workspaceMembers: {
            where: { workspaceId },
            select: { role: true },
          },
        },
      });

      if (!found)
        throw new AuthError("Choose an active account", "BAD_REQUEST", 400);
      if (!found.workspaceMembers.length)
        throw new AuthError(
          "That account holds no seat in this workspace. Invite them first: matching never seats anybody.",
          "BAD_REQUEST",
          400,
        );
      account = found;
    }
    const linked = await tx.externalIdentity.update({
      where: { id: who.id },
      data: account
        ? { userId: account.id, matchedAt: new Date(), matchedById: actorId }
        : { userId: null, matchedAt: null, matchedById: actorId },
      select: { id: true, userId: true },
    });

    return { linked, name: who.name ?? who.email ?? "Unknown", account };
  });
  await recordAudit({
    teamId,
    actor: { id: actorId },
    action: "import.author_matched",
    targetType: "user",
    targetId: result.linked.userId ?? input.id,
    summary: result.account
      ? `Matched imported author ${result.name} to an existing account`
      : `Unmatched imported author ${result.name}`,
    metadata: { identityId: result.linked.id, matched: Boolean(result.account) },
  });
  return result.linked;
}

/**
 * The relationships still parked for this team's workspace, waiting for another team to be
 * imported. They are retried after every import of the workspace ends.
 */
export async function listParkedEdges(teamId: string, role: Role) {
  assertRole(role, "ADMIN");
  const team = await prisma.team.findUnique({
    where: { id: teamId },
    select: { workspaceId: true },
  });

  if (!team?.workspaceId) return { count: 0, oldestAt: null, sample: [] };
  const [count, oldest, sample] = await Promise.all([
    prisma.deferredEdge.count({
      where: { workspaceId: team.workspaceId, resolvedAt: null },
    }),
    prisma.deferredEdge.findFirst({
      where: { workspaceId: team.workspaceId, resolvedAt: null },
      orderBy: { createdAt: "asc" },
      select: { createdAt: true },
    }),
    prisma.deferredEdge.findMany({
      where: { workspaceId: team.workspaceId, resolvedAt: null },
      orderBy: { createdAt: "asc" },
      take: 5,
      select: { fromIdentifier: true, type: true, toIdentifier: true },
    }),
  ]);

  return {
    count,
    oldestAt: oldest?.createdAt.toISOString() ?? null,
    sample: sample.map(
      (edge) => `${edge.fromIdentifier} → ${edge.toIdentifier} (${edge.type})`,
    ),
  };
}

export async function listImportCheckpoints(teamId: string, take = 5) {
  return prisma.importCheckpoint.findMany({
    where: { teamId },
    orderBy: { checkedAt: "desc" },
    include: { decisions: { orderBy: { revision: "desc" }, take: 10 } },
    take,
  });
}

export async function recordCutoverDecision(
  teamId: string,
  actor: { id: string; role: Role },
  input: {
    checkpointId: string;
    approved: boolean;
    revision: number;
    note: string;
  },
) {
  assertRole(actor.role, "ADMIN");
  const note = input.note.trim();
  if (
    !note ||
    note.length > 2000 ||
    !Number.isSafeInteger(input.revision) ||
    input.revision < 0 ||
    !input.checkpointId
  )
    throw new AuthError(
      "Enter a decision note up to 2,000 characters",
      "BAD_REQUEST",
      400,
    );
  return prisma.$transaction(async (tx) => {
    const team = await tx.$queryRaw<
      { workspaceId: string | null }[]
    >`SELECT "workspaceId" FROM "Team" WHERE id=${teamId} FOR UPDATE`;
    const workspaceId = team[0]?.workspaceId;
    if (!workspaceId)
      throw new AuthError("Unknown workspace", "NOT_FOUND", 404);
    const checkpoint = await tx.importCheckpoint.findFirst({
      where: { teamId, workspaceId },
      orderBy: { checkedAt: "desc" },
      include: { decisions: { orderBy: { revision: "desc" }, take: 1 } },
    });
    const last = checkpoint?.decisions[0];
    if (
      !checkpoint ||
      checkpoint.id !== input.checkpointId ||
      (last?.revision ?? 0) !== input.revision
    )
      throw new AuthError(
        "The checkpoint or decision changed. Refresh to review the latest result.",
        "CONFLICT",
        409,
      );
    if (input.approved) {
      const run = await tx.importRun.findFirst({
        where: {
          teamId,
          workspaceId,
          source: "linear-api",
          status: { notIn: ["cancelled", "planned"] },
        },
        orderBy: { createdAt: "desc" },
      });
      const report = jsonObject<Report>(run?.report);
      if (
        run?.id !== checkpoint.runId ||
        run.status !== "completed" ||
        !report.reconciliation?.clean ||
        !report.inventory?.project ||
        report.errors?.length ||
        checkpoint.sourceIssues !== checkpoint.imported ||
        (await tx.importException.count({
          where: { runId: checkpoint.runId, resolvedAt: null },
        }))
      ) {
        throw new AuthError(
          "Approval requires the latest import to finish with a clean comparison and no open exceptions.",
          "CONFLICT",
          409,
        );
      }
    }
    return tx.importCutoverDecision.create({
      data: {
        checkpointId: checkpoint.id,
        revision: input.revision + 1,
        approved: input.approved,
        note,
        reviewerId: actor.id,
      },
    });
  });
}

async function forgetKey(
  run: ImportRun,
  db: Prisma.TransactionClient = prisma,
) {
  if (!run.workspaceId) return;

  await db.integrationCredential.deleteMany({
    where: {
      workspaceId: run.workspaceId,
      provider: CREDENTIAL_PROVIDER,
      name: credentialName(run.id),
    },
  });
}

/** Stops a queued or running run and forgets its key. A step in flight finishes its page. */
export async function cancelImportRun(
  teamId: string,
  runId: string,
  role: Role,
) {
  assertRole(role, "MEMBER");
  const run = await getImportRun(teamId, runId);

  if (!run) throw new AuthError("Import not found", "NOT_FOUND", 404);
  await prisma.$transaction(async (tx) => {
    const changed = await tx.importRun.updateMany({
      where: {
        id: runId,
        teamId,
        status: { in: ["queued", "running", "paused"] },
      },
      data: {
        status: "cancelled",
        finishedAt: new Date(),
        lockedAt: null,
        lockedBy: null,
      },
    });
    if (changed.count) await forgetKey(run, tx);
  });
}

/**
 * Stops a run between steps and keeps where it got to: the stage, the cursor and the key. A
 * step in flight finishes its page, but its save is discarded with the lease, and that page is
 * redone on resume. Every page is safe to redo: each record is recognised by its id.
 */
export async function pauseImportRun(
  teamId: string,
  runId: string,
  role: Role,
) {
  assertRole(role, "MEMBER");
  const run = await getImportRun(teamId, runId);

  if (!run) throw new AuthError("Import not found", "NOT_FOUND", 404);
  await prisma.importRun.updateMany({
    where: { id: runId, teamId, status: { in: ["queued", "running"] } },
    data: { status: "paused", lockedAt: null, lockedBy: null },
  });
}

type Replacement = { apiKey: string; actorId: string };

/** Validate the source before writing a replacement key, including after a terminal failure. */
async function checkSource(run: ImportRun, apiKey: string) {
  const report = jsonObject<Report>(run.report);
  const manifest = report.plan?.manifest;
  const bound = manifest ?? report.planDraft?.source;
  if (!report.teamKey || (!manifest && run.stage !== "plan")) {
    throw new AuthError(
      "The original source identity is missing. Start a new import.",
      "BAD_REQUEST",
      400,
    );
  }
  const source = await discoverLinearTeam(apiKey, report.teamKey);
  if (
    bound &&
    (bound.team.id !== source.team.id ||
      bound.organization.id !== source.organization.id ||
      (manifest && manifest.destinationTeamId !== run.teamId))
  ) {
    throw new AuthError(
      "The replacement key must belong to the original Linear organization and team",
      "BAD_REQUEST",
      400,
    );
  }
}

async function continueRun(
  teamId: string,
  runId: string,
  role: Role,
  from: "paused" | "failed",
  replacement?: Replacement,
) {
  const retry = from === "failed";
  assertRole(role, retry || replacement ? "ADMIN" : "MEMBER");
  const run = await getImportRun(teamId, runId);
  if (!run || !run.workspaceId)
    throw new AuthError("Import not found", "NOT_FOUND", 404);
  if (run.status !== from)
    throw new AuthError(
      retry
        ? "Only a failed import can be retried"
        : "Only a paused import can be resumed",
      "BAD_REQUEST",
      400,
    );
  const workspaceId = run.workspaceId;
  const apiKey = replacement?.apiKey.trim();
  if (apiKey) await checkSource(run, apiKey);
  const counts = jsonObject<Counts>(run.counts);
  const report = jsonObject<Report>(run.report);
  // Remove only a terminal step failure on retry. Gaps encountered on earlier pages still matter.
  if (retry && run.error && report.errors?.at(-1) === run.error)
    report.errors.pop();
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Team" WHERE id=${teamId} FOR UPDATE`;
    const other = await tx.importRun.findFirst({
      where: {
        teamId,
        id: { not: runId },
        source: "linear-api",
        status: { in: ["running", "queued", "paused"] },
      },
      select: { id: true },
    });
    if (other)
      throw new AuthError("Another import is in progress", "CONFLICT", 409);
    const changed = await tx.importRun.updateMany({
      where: { id: runId, teamId, status: from },
      data: {
        status: "queued",
        lockedAt: null,
        lockedBy: null,
        error: null,
        finishedAt: null,
        ...(retry
          ? { counts: { ...counts, failures: 0, rateLimited: 0 }, report }
          : {}),
      },
    });
    if (!changed.count)
      throw new AuthError(
        "The run changed. Refresh and try again.",
        "CONFLICT",
        409,
      );
    if (apiKey && replacement) {
      await putIntegrationCredential(
        workspaceId,
        replacement.actorId,
        role,
        {
          provider: CREDENTIAL_PROVIDER,
          name: credentialName(runId),
          secret: apiKey,
          teamId,
        },
        tx,
      );
    } else {
      const key = await tx.integrationCredential.findFirst({
        where: {
          teamId,
          workspaceId,
          provider: CREDENTIAL_PROVIDER,
          name: credentialName(run.id),
        },
        select: { id: true },
      });
      if (!key)
        throw new AuthError(
          "The Linear key for this import was removed. Supply a replacement key.",
          "BAD_REQUEST",
          400,
        );
    }
    await enqueueJob(
      {
        kind: "import.run",
        payload: { runId },
        teamId,
        workspaceId,
        dedupeKey: `import:run:${runId}:${from}:${randomUUID()}`,
      },
      tx,
    );
    return tx.importRun.findFirst({ where: { id: runId, teamId } });
  });
}

export function resumeImportRun(
  teamId: string,
  runId: string,
  role: Role,
  replacement?: Replacement,
) {
  return continueRun(teamId, runId, role, "paused", replacement);
}

export function retryImportRun(
  teamId: string,
  runId: string,
  role: Role,
  replacement?: Replacement,
) {
  return continueRun(teamId, runId, role, "failed", replacement);
}

export async function restartImportRun(
  teamId: string,
  runId: string,
  role: Role,
  userId: string,
  apiKey: string,
) {
  assertRole(role, "ADMIN");
  const run = await getImportRun(teamId, runId);
  if (!run || run.source !== "linear-api")
    throw new AuthError("Import not found", "NOT_FOUND", 404);
  if (
    !["failed", "partial", "completed", "planned", "cancelled"].includes(
      run.status,
    )
  )
    throw new AuthError(
      "Finish or cancel this run before restarting",
      "CONFLICT",
      409,
    );
  if (!apiKey.trim())
    throw new AuthError("Enter a Linear API key", "BAD_REQUEST", 400);
  await checkSource(run, apiKey.trim());
  const report = jsonObject<Report>(run.report);
  // Invitations require an explicit decision for each new run.
  return startImportRun(teamId, userId, role, {
    apiKey,
    teamKey: report.teamKey,
    dryRun: report.dryRun,
    incremental: Boolean(report.delta),
    inviteMembers: false,
  });
}

/**
 * Runs one step of a run. Returns the run as it stands, or `null` when it does not exist. A
 * step that cannot claim the lease (another step holds it, a retry is not due, or the run is
 * finished or cancelled) does nothing. `viaJob` is set when the job runner called: then an
 * unfinished run queues its own continuation, so it advances even when nobody is watching.
 */
export async function runImportStep(input: {
  runId: string;
  teamId?: string | null;
  viaJob?: boolean;
}): Promise<ImportRun | null> {
  const now = new Date();
  const token = randomUUID();
  const claimed = await prisma.importRun.updateMany({
    where: {
      id: input.runId,
      ...(input.teamId ? { teamId: input.teamId } : {}),
      status: { in: ["queued", "running"] },
      OR: [{ lockedAt: null }, { lockedAt: { lte: now } }],
    },
    data: {
      status: "running",
      lockedAt: new Date(now.getTime() + LEASE_MS),
      lockedBy: token,
      error: null,
    },
  });

  if (!claimed.count) {
    const busy = await (input.teamId
      ? getImportRun(input.teamId, input.runId)
      : prisma.importRun.findUnique({ where: { id: input.runId } }));
    if (
      input.viaJob &&
      busy?.status === "running" &&
      busy.lockedBy &&
      busy.lockedAt
    )
      await enqueueJob({
        kind: "import.run",
        teamId: busy.teamId,
        workspaceId: busy.workspaceId,
        payload: { runId: busy.id },
        runAt: new Date(busy.lockedAt.getTime() + 1000),
        dedupeKey: `import:watch:${busy.id}:${busy.lockedBy}:${busy.lockedAt.getTime()}`,
      });
    return busy;
  }
  const run = await prisma.importRun.findUnique({ where: { id: input.runId } });

  if (!run || (input.teamId && run.teamId !== input.teamId)) return null;
  if (run.lockedBy !== token || run.status !== "running") return run;
  const counts = jsonObject<Counts>(run.counts);
  const report = jsonObject<Report>(run.report);
  const deadline = Date.now() + STEP_BUDGET_MS;

  try {
    let renewAfter = Date.now() + LEASE_MS / 3;
    const budget = {
      requests: 0,
      cost: 0,
      waitUntil: 0,
      beforeRequest: async () => {
        if (Date.now() < renewAfter) return;
        const renew = await prisma.importRun.updateMany({
          where: { id: run.id, lockedBy: token, status: "running" },
          data: { lockedAt: new Date(Date.now() + LEASE_MS) },
        });
        if (!renew.count)
          throw new Error("Import stopped or assigned to another worker");
        renewAfter = Date.now() + LEASE_MS / 3;
      },
    };
    const { value: outcomePromise, suppressed } = await importBudget
      .run(budget, () => runWithoutEffects(() => step(run, counts, report, deadline)))
      .finally(() => {
        counts.sourceRequests = (counts.sourceRequests ?? 0) + budget.requests;
        counts.complexity = (counts.complexity ?? 0) + budget.cost;
      });
    const outcome = await outcomePromise;
    // What the replay held is kept on the run, so an operator can see what was not sent.
    counts.suppressedEffects = (counts.suppressedEffects ?? 0) + suppressed;
    const nextAttempt =
      outcome.status === "running" && budget.waitUntil > Date.now()
        ? new Date(budget.waitUntil + 1000)
        : null;

    const finished = outcome.status !== "running";
    const saved = await prisma.$transaction(async (tx) => {
      const updated = await tx.importRun.updateMany({
        // A run cancelled while this step ran stays cancelled, and its progress is not written.
        where: { id: run.id, lockedBy: token, status: "running" },
        data: {
          stage: outcome.stage,
          cursor: outcome.cursor ?? null,
          status: outcome.status,
          error: outcome.error ?? null,
          counts,
          report,
          lockedAt: nextAttempt,
          lockedBy: null,
          ...(run.startedAt ? {} : { startedAt: now }),
          ...(finished ? { finishedAt: new Date() } : {}),
        },
      });

      if (!updated.count) return updated;
      await saveExceptions(run, report, tx);
      if (finished) {
        await forgetKey(run, tx);
        if (outcome.status === "completed" || outcome.status === "partial")
          await finalizeImport(tx, run, report);
      } else {
        await enqueueJob(
          {
            kind: "import.run",
            payload: { runId: run.id },
            teamId: run.teamId,
            workspaceId: run.workspaceId,
            runAt: nextAttempt ?? undefined,
            dedupeKey: `import:run:${run.id}:${token}`,
          },
          tx,
        );
      }
      return updated;
    });
    if (!saved.count) return getImportRun(run.teamId, run.id);
    logger.info("import.step", {
      runId: run.id,
      stage: outcome.stage,
      status: outcome.status,
    });
    if (outcome.status === "completed" || outcome.status === "partial")
      await announceImport(run, counts, report);
  } catch (error) {
    await failed(run, token, counts, report, error);
  }

  return getImportRun(run.teamId, run.id);
}

/** Commit the clean checkpoint, queue and terminal status together. */
async function finalizeImport(
  tx: Prisma.TransactionClient,
  run: ImportRun,
  report: Report,
) {
  await enqueueJob(
    {
      kind: "search.reindex_team",
      payload: { teamId: run.teamId },
      teamId: run.teamId,
      dedupeKey: `import:reindex:${run.id}`,
      workspaceId: run.workspaceId,
    },
    tx,
  );

  // A clean final check is a checkpoint (1.30): from here a cutover can be judged, and a later
  // import is measured against it.
  const check = report.reconciliation;

  if (check?.clean && !report.errors?.length) {
    await tx.importCheckpoint.create({
      data: {
        teamId: run.teamId,
        workspaceId: run.workspaceId,
        runId: run.id,
        checkedAt: new Date(check.checkedAt),
        sourceIssues: check.sourceIssues,
        imported: check.imported,
        // When each stream was last read. A later delta starts a little before its own stream's
        // mark, so a change made while a page was being copied is still seen.
        streams: {
          issues: (run.startedAt ?? new Date()).toISOString(),
          projects: (run.startedAt ?? new Date()).toISOString(),
          labels: (run.startedAt ?? new Date()).toISOString(),
          cycles: (run.startedAt ?? new Date()).toISOString(),
          documents: (run.startedAt ?? new Date()).toISOString(),
        },
      },
      select: { id: true },
    });
    // The same clean end writes what it brought, as a manifest per kind of record.
    await writeManifests(tx, run, report);
  }

  // What the source holds and no adapter carries is said once per operation. It is an open
  // exception, so nobody approves a cutover over work that was left behind without reading it.
  if (report.dryRun) return;
  report.adapters = adapterVersions();
  await tx.importRun.update({
    where: { id: run.id },
    data: { report },
  });
  const left = unmappableOperations();

  if (left.length)
    await tx.importException.createMany({
      data: left.map((item) => ({
        runId: run.id,
        stage: "done",
        message: item.message,
        detail: {
          kind: "unmappable",
          adapter: item.adapter,
          version: item.version,
          operation: item.operation,
        },
        fingerprint: createHash("sha256")
          .update("done\\n" + item.message)
          .digest("hex"),
      })),
      skipDuplicates: true,
    });
}

/**
 * The manifest of what an import brought: one row for the import as a whole and one for each
 * kind of record it checked, each one version higher than the last for the same source
 * workspace, target team and kind. It holds counts and mappings only, never content.
 */
async function writeManifests(
  tx: Prisma.TransactionClient,
  run: ImportRun,
  report: Report,
) {
  const base = report.plan?.manifest;

  if (!base || !run.workspaceId) return;
  const scope = {
    workspaceId: run.workspaceId,
    teamId: run.teamId,
    source: run.source,
    sourceWorkspaceId: base.organization.id,
    sourceTeamId: base.team.id,
    runId: run.id,
  };
  const inventory = report.inventory ?? {};
  const check = report.reconciliation;

  for (const resourceType of ["all", ...Object.keys(inventory).sort()]) {
    const latest = await tx.importManifest.findFirst({
      where: {
        workspaceId: scope.workspaceId,
        source: run.source,
        sourceWorkspaceId: scope.sourceWorkspaceId,
        sourceTeamId: scope.sourceTeamId,
        resourceType,
      },
      orderBy: { version: "desc" },
      select: { version: true },
    });

    await tx.importManifest.create({
      data: {
        ...scope,
        resourceType,
        version: (latest?.version ?? 0) + 1,
        manifest: {
          generatedAt: new Date().toISOString(),
          organization: { id: base.organization.id, name: base.organization.name },
          team: { id: base.team.id, key: base.team.key, name: base.team.name },
          capabilities: base.capabilities ?? null,
          inventory:
            resourceType === "all"
              ? inventory
              : { [resourceType]: inventory[resourceType] ?? null },
          ...(resourceType === "all" && check
            ? {
                reconciliation: {
                  checkedAt: check.checkedAt,
                  sourceIssues: check.sourceIssues,
                  imported: check.imported,
                  missing: check.missing,
                  changed: check.changed,
                  gone: check.gone,
                },
              }
            : {}),
        },
      },
      select: { id: true },
    });
  }
}

/** The newest manifest of each kind for a team, newest first. */
export async function listImportManifests(teamId: string, take = 20) {
  return prisma.importManifest.findMany({
    where: { teamId },
    orderBy: { createdAt: "desc" },
    take: Math.min(100, Math.max(1, take)),
    select: {
      resourceType: true,
      version: true,
      source: true,
      sourceTeamId: true,
      runId: true,
      manifest: true,
      createdAt: true,
    },
  });
}
async function announceImport(run: ImportRun, counts: Counts, report: Report) {
  await emitDomainEvent(
    {
      teamId: run.teamId,
      type: "import.completed",
      actorId: run.requestedById,
      resourceType: "importRun",
      resourceId: run.id,
      payload: { runId: run.id, counts, status: finished(report).status },
    },
    { bestEffort: true },
  );
}

/** The most times a run waits for Linear's rate limit before it gives up for good. */
const MAX_RATE_LIMIT_WAITS = 12;

/**
 * The wait a rate limit asked for, as the error carries it. Read by shape, not by class: what
 * matters is that Linear said when, not which module threw.
 */
const retryAtOf = (error: unknown): number | null => {
  const retryAt = (error as { retryAt?: unknown } | null)?.retryAt;

  return typeof retryAt === "number" && Number.isFinite(retryAt)
    ? retryAt
    : null;
};

/**
 * A step that threw. The failure is counted and the lease is held into the future, so the
 * next attempt waits for a backoff instead of hammering a broken key. After `MAX_FAILURES`
 * the run fails for good and its key is forgotten.
 */
async function failed(
  run: ImportRun,
  token: string,
  counts: Counts,
  report: Report,
  error: unknown,
) {
  const message = error instanceof Error ? error.message : "Import step failed";

  // A wait Linear asked for is honored to the second and is not a failure. It is still counted,
  // so a run that is told to wait forever stops instead of waiting forever.
  const retryAt = retryAtOf(error);
  const limited =
    retryAt !== null ||
    (error instanceof Error && error.name === "LinearRateLimited");

  counts.failures = (counts.failures ?? 0) + (limited ? 0 : 1);
  counts.rateLimited = (counts.rateLimited ?? 0) + (limited ? 1 : 0);

  const exhausted =
    counts.failures >= MAX_FAILURES ||
    counts.rateLimited > MAX_RATE_LIMIT_WAITS;

  // A wait, or a failure the next attempt recovers from, is not something the import left out:
  // only a failure for good is written into the report.
  if (exhausted) pushError(report, message);
  const backoffMs = Math.min(
    30 * 60_000,
    15_000 * 2 ** Math.max(counts.failures, 1),
  );
  const now = new Date();
  // A little jitter, never before the moment Linear named, so many runs told to wait until
  // the same second do not all knock at once.
  const jitter = (spread: number) => Math.floor(Math.random() * (spread + 1));
  const resumeAt =
    retryAt !== null && retryAt > now.getTime()
      ? new Date(retryAt + jitter(30_000))
      : new Date(now.getTime() + backoffMs + jitter(Math.floor(backoffMs / 5)));

  await prisma.$transaction(async (tx) => {
    const saved = await tx.importRun.updateMany({
      where: { id: run.id, lockedBy: token, status: "running" },
      data: {
        status: exhausted ? "failed" : "queued",
        error: message,
        counts,
        report,
        lockedAt: exhausted ? null : resumeAt,
        lockedBy: null,
        ...(exhausted ? { finishedAt: now } : {}),
      },
    });
    if (!saved.count) return;
    await saveExceptions(run, report, tx);
    if (exhausted) await forgetKey(run, tx);
    else
      await enqueueJob(
        {
          kind: "import.run",
          payload: { runId: run.id },
          teamId: run.teamId,
          workspaceId: run.workspaceId,
          runAt: new Date(resumeAt.getTime() + 1000),
          dedupeKey: `import:run:${run.id}:${token}:retry`,
        },
        tx,
      );
  });
  logger.warn(
    "import.step_failed",
    { runId: run.id, failures: counts.failures },
    error,
  );
}

/** One stage of the run. Reads the key fresh each time, so a cancelled run's key is never used. */
async function step(
  run: ImportRun,
  counts: Counts,
  report: Report,
  deadline: number,
): Promise<Outcome> {
  const team = await prisma.team.findUnique({
    where: { id: run.teamId },
    select: {
      id: true,
      key: true,
      slug: true,
      workspaceId: true,
      keyAliases: { select: { key: true } },
    },
  });

  if (!team || team.workspaceId !== run.workspaceId)
    throw new Error(
      "The team of this import is no longer in the selected workspace",
    );
  const apiKey = run.workspaceId
    ? await readIntegrationSecret({
        workspaceId: run.workspaceId,
        provider: CREDENTIAL_PROVIDER,
        name: credentialName(run.id),
      })
    : null;

  if (!apiKey) {
    throw new Error(
      "The Linear key of this import is gone. Start a new import.",
    );
  }
  const teamKey = report.teamKey ?? teamIdentifiers(team)[0] ?? "";
  const filter: LinearIssueFilter = { team: { key: { eq: teamKey } } };

  switch (run.stage) {
    case "plan":
      return planStage(run, apiKey, teamKey, filter, counts, report, deadline);
    case "states": {
      const states = await importLinearStates(
        run.teamId,
        apiKey,
        teamKey,
        run.id,
        run,
      );

      if (run.workspaceId) {
        const rows = await prisma.importMapping.findMany({
          where: { runId: run.id, targetType: "state" },
          select: { sourceId: true, targetId: true },
        });

        await rememberCrosswalkMany(run, "state", rows);
      }
      report.statesCreated = states.created.map((state) => state.name);
      const settings = report.plan?.manifest?.team;

      report.triage = settings?.triageEnabled ?? states.triage;
      const duration = settings?.cycleDuration;

      const weeks =
        duration && Number.isInteger(duration) && duration >= 1 && duration <= 8
          ? duration
          : undefined;
      const cyclesEnabled = settings?.cyclesEnabled;
      await prisma.team.updateMany({
        where: {
          id: run.teamId,
          OR: [
            { triageEnabled: { not: report.triage } },
            ...(typeof cyclesEnabled === "boolean"
              ? [{ cyclesEnabled: { not: cyclesEnabled } }]
              : []),
            ...(weeks ? [{ cycleDurationWeeks: { not: weeks } }] : []),
          ],
        },
        data: {
          triageEnabled: report.triage,
          cyclesEnabled,
          cycleDurationWeeks: weeks,
        },
      });
      // The team's Triage state follows its setting, as it does in the settings screen.
      await syncTriageState(prisma, run.teamId);
      if (settings) {
        const mapped = settings.defaultIssueState?.id
          ? await crosswalkTarget(
              crosswalkKey(run, "state", settings.defaultIssueState.id),
            )
          : null;
        if (mapped) {
          try {
            await setDefaultIssueState(run.teamId, mapped, "ADMIN");
          } catch (error) {
            if (!(error instanceof AuthError) || error.code !== "BAD_REQUEST")
              throw error;
            pushError(
              report,
              "Default state could not be applied. " + error.message,
            );
          }
        } else if (settings.defaultIssueState?.id)
          pushError(report, "The default issue state requires manual mapping");
        const current = await prisma.team.findUniqueOrThrow({
          where: { id: run.teamId },
          select: {
            estimateScale: true,
            cycleCooldownDays: true,
            autoArchivePeriod: true,
            autoClosePeriod: true,
            autoCloseParent: true,
          },
        });
        const data: Prisma.TeamUpdateInput = {};
        const scale = settings.issueEstimationType?.toLowerCase();
        const estimateScale =
          scale === "notused" || scale === "none"
            ? "off"
            : scale === "tshirtsize"
              ? "tshirt"
              : scale;
        if (
          estimateScale &&
          (ESTIMATE_SCALES as readonly string[]).includes(estimateScale)
        ) {
          if (current.estimateScale !== estimateScale)
            data.estimateScale = estimateScale;
        } else if (scale)
          pushError(report, "Unsupported estimate scale " + scale);
        const cooldown = (settings.cycleCooldownTime ?? -1) * 7;
        if (
          Number.isInteger(cooldown) &&
          cooldown >= 0 &&
          cooldown <= 365 &&
          current.cycleCooldownDays !== cooldown
        )
          data.cycleCooldownDays = cooldown;
        if (report.lifecycleRules) {
          if (
            typeof settings.autoCloseParentIssues === "boolean" &&
            current.autoCloseParent !== settings.autoCloseParentIssues
          )
            data.autoCloseParent = settings.autoCloseParentIssues;
          for (const field of [
            "autoArchivePeriod",
            "autoClosePeriod",
          ] as const) {
            const period = settings[field];
            if (period === undefined || period === current[field]) continue;
            if (period === null || [1, 3, 6, 9, 12].includes(period))
              data[field] = period;
            else
              pushError(
                report,
                "Unsupported automatic lifecycle period for " + field,
              );
          }
        } else if (
          (settings.autoArchivePeriod !== undefined &&
            settings.autoArchivePeriod !== current.autoArchivePeriod) ||
          (settings.autoClosePeriod !== undefined &&
            settings.autoClosePeriod !== current.autoClosePeriod) ||
          (settings.autoCloseParentIssues != null &&
            settings.autoCloseParentIssues !== current.autoCloseParent)
        ) {
          pushError(
            report,
            "Automatic closing or archiving differs from Linear. Review lifecycle settings before cutover.",
          );
        }
        if (Object.keys(data).length)
          await prisma.team.update({ where: { id: run.teamId }, data });
      }
      counts.statesCreated = states.created.length;
      if (states.updated) counts.statesUpdated = states.updated;

      return { stage: "labels", status: "running", cursor: null };
    }
    case "labels": {
      const labels = await importLinearLabels(
        run.teamId,
        apiKey,
        teamKey,
        run.id,
        run,
      );

      counts.labels = labels.created;
      counts.labelsUpdated = labels.updated;

      return { stage: "cycles", status: "running", cursor: null };
    }
    case "cycles": {
      const cycles = await importLinearCycles(
        run.teamId,
        apiKey,
        teamKey,
        run.id,
        run,
        report.plan?.manifest?.team.cyclesEnabled,
      );

      counts.cycles = cycles.created;

      return { stage: "projects", status: "running", cursor: null };
    }
    case "projects": {
      const projects = await importLinearProjects(
        run.teamId,
        apiKey,
        teamKey,
        run.id,
        {
          requestedById: run.requestedById,
          workspaceId: run.workspaceId,
          members: await membersByEmail(run.teamId),
          page: { after: run.cursor },
          report,
          say: (message) => pushError(report, message),
        },
      );

      counts.projects = (counts.projects ?? 0) + projects.created;
      counts.projectsUpdated = (counts.projectsUpdated ?? 0) + projects.updated;
      counts.milestones = (counts.milestones ?? 0) + projects.milestones;
      counts.documents = (counts.documents ?? 0) + projects.documents;
      counts.initiatives = (counts.initiatives ?? 0) + projects.initiatives;
      counts.inlineMedia =
        (counts.inlineMedia ?? 0) + (projects.inlineMedia ?? 0);

      if (projects.next)
        return { stage: "projects", status: "running", cursor: projects.next };
      return { stage: "issues", status: "running", cursor: null };
    }
    case "users": {
      const people = await importLinearMembers(
        run.teamId,
        apiKey,
        teamKey,
        run.id,
        {
          scope: run,
          invite: Boolean(report.inviteMembers),
          invitedById: run.requestedById,
          origin: (process.env.AUTH_URL ?? "").replace(/\/$/, ""),
        },
      );

      counts.members = people.mapped;
      counts.membersMissing = people.missing;
      counts.membersInvited = people.invited;

      return { stage: "states", status: "running", cursor: null };
    }
    case "issues":
      return issuesStage(
        run,
        apiKey,
        team,
        report.delta
          ? { ...filter, updatedAt: { gte: report.delta.since } }
          : filter,
        counts,
        report,
        deadline,
      );
    case "links":
      return linksStage(run, counts, report);
    case "templates":
    case "views": {
      const sourceTeam = report.plan?.manifest?.team.id;
      const next = run.stage === "templates" ? "views" : "inventory";
      if (!sourceTeam) {
        pushError(report, "Cannot map preferences without source identity");
        return { stage: next, status: "running", cursor: null };
      }
      const page = await importPreferences(
        run,
        apiKey,
        teamKey,
        sourceTeam,
        run.stage,
        await allowedEstimates(run.teamId),
        (msg) => pushError(report, msg),
      );
      counts[run.stage] = (counts[run.stage] ?? 0) + page.created;
      return {
        stage: page.after
          ? run.stage === "templates"
            ? "templates"
            : "views"
          : next,
        status: "running",
        cursor: page.after ?? null,
      };
    }
    case "inventory": {
      const result = await reconcileInventory(run, apiKey, teamKey, (message) =>
        pushError(report, message),
      );
      (report.inventory ??= {})[result.kind] = result.summary;
      return {
        stage: result.next ? "inventory" : "reconcile",
        status: "running",
        cursor: result.next ?? null,
      };
    }
    case "reconcile":
      return reconcileStage(run, apiKey, teamKey, filter, report, deadline);
    default:
      throw new Error("The import cannot resume at this stage");
  }
}

async function membersByEmail(teamId: string) {
  const rows = await prisma.membership.findMany({
    where: { teamId },
    select: { userId: true, user: { select: { email: true } } },
  });

  return new Map(
    rows.map((row) => [row.user.email.toLowerCase(), row.userId] as const),
  );
}

/**
 * The plan: what the import will bring, counted without writing a row. A dry run stops here
 * with the plan as its report. A real run refuses to go on unless every issue already in the
 * team came from an import, because numbers can only be kept where none are taken.
 */
async function planStage(
  run: ImportRun,
  apiKey: string,
  teamKey: string,
  filter: LinearIssueFilter,
  counts: Counts,
  report: Report,
  deadline: number,
): Promise<Outcome> {
  const draft = report.planDraft;
  if (report.delta) counts.deltaPlanned = draft?.deltaPlanned ?? 0;
  const discovered =
    draft?.source ?? (await discoverLinearTeam(apiKey, teamKey));

  if (
    report.delta &&
    (report.delta.teamId !== discovered.team.id ||
      report.delta.organizationId !== discovered.organization.id)
  )
    throw new Error(
      "Checkpoint belongs to a different Linear team or organization",
    );
  // Before any member or setting: can this key read every collection the import takes? A
  // required one it cannot read stops the plan here; an optional one is recorded and skipped.
  if (!draft) {
    const checked = await preflightCollections(apiKey, teamKey);

    report.preflight = checked;
    if (checked.missing.length) {
      const why = checked.checks
        .filter((check) => check.required && !check.ok)
        .map((check) => `${check.collection}: ${check.detail}`)
        .join("; ");

      throw new Error(
        `The key cannot read ${checked.missing.join(", ")} (${why}). The plan stops before anything is imported.`,
      );
    }
  }
  // Probe the full issue selection before importing any members or settings.
  if (!draft) await fetchLinearIssuePage(apiKey, { filter, first: 1 });
  if (run.workspaceId) {
    const bound = await prisma.sourceMapping.findFirst({
      where: {
        workspaceId: run.workspaceId,
        source: run.source,
        resourceType: "team",
        OR: [{ targetId: run.teamId }, { sourceId: discovered.team.id }],
      },
      select: { sourceId: true, targetId: true },
    });

    if (
      bound &&
      (bound.targetId !== run.teamId || bound.sourceId !== discovered.team.id)
    )
      throw new Error(
        "This import would mix two team mappings. Choose the original source and destination.",
      );
  }
  let after = run.cursor ?? undefined;
  const cursors = new Set<string>(after ? [after] : []);
  let total = draft?.total ?? 0;
  let any = total > 0;
  const byState: Record<string, number> = Object.assign(
    Object.create(null),
    draft?.byState,
  );
  // Who the source names as a creator, by how the source names them.
  const creators = new Map<
    string,
    { name: string | null; email: string | null }
  >(draft?.creators);

  do {
    const page = await fetchLinearIssueRefs(apiKey, { after, filter });

    for (const node of page.nodes) {
      any = true;
      if (
        report.delta &&
        (!node.updatedAt || node.updatedAt >= report.delta.since)
      )
        counts.deltaPlanned = (counts.deltaPlanned ?? 0) + 1;
      total += 1;
      const name = node.state?.name ?? "No state";

      byState[name] = (byState[name] ?? 0) + 1;
      if (node.creator) {
        creators.set(
          node.creator.id ??
            `email:${(node.creator.email ?? "").toLowerCase()}`,
          { name: node.creator.name ?? null, email: node.creator.email },
        );
      }
    }
    after = nextLinearCursor(page, cursors);
    if (
      after &&
      (Date.now() >= deadline || importBudget.getStore()?.waitUntil)
    ) {
      report.planDraft = {
        source: discovered,
        creators: [...creators],
        byState,
        total,
        ...(report.delta ? { deltaPlanned: counts.deltaPlanned ?? 0 } : {}),
      };
      counts.planned = total;
      return { stage: "plan", status: "running", cursor: after };
    }
  } while (after);

  const linearStates = (await fetchLinearWorkflowStates(apiKey, teamKey)).nodes;
  const existingIssues = await prisma.issue.count({
    where: { teamId: run.teamId },
  });
  let importedEarlier = 0;

  if (existingIssues) {
    // A crash can leave the durable issue and its crosswalk committed before the
    // per-run mapping. Count each local row at most once, even on resumed pages.
    const result = await prisma.$queryRaw<{ total: bigint }[]>`
      SELECT COUNT(*) AS total FROM "Issue" i
      WHERE i."teamId"=${run.teamId}
      AND (
        EXISTS (SELECT 1 FROM "ImportMapping" m INNER JOIN "ImportRun" r ON r.id=m."runId"
                WHERE r."teamId"=i."teamId" AND m."targetType"='issue' AND m."targetId"=i.id)
        OR EXISTS (SELECT 1 FROM "SourceMapping" s
                   WHERE s."workspaceId"=${run.workspaceId} AND s.source=${run.source}
                     AND s."resourceType" IN ('issue','issueUuid') AND s."targetId"=i.id)
      )`;
    importedEarlier = Number(result[0]?.total ?? 0);
  }
  const members = await membersByEmail(run.teamId);
  // The people the source names who have no account here. Nobody is invited or invented for
  // them: the list is what an admin sees, to invite deliberately (G04).
  const notMembers = [...creators.values()].filter(
    (who) => !(who.email && members.has(who.email.toLowerCase())),
  );
  const teamFound = any || linearStates.length > 0;
  const freshTeam = existingIssues === 0 || importedEarlier >= existingIssues;

  delete report.planDraft;
  report.plan = {
    manifest: {
      ...discovered,
      generatedAt: new Date().toISOString(),
      destinationTeamId: run.teamId,
      version: 1,
      // What the key can read, so a later delta knows which collections were ever taken.
      capabilities: Object.fromEntries(
        (report.preflight?.checks ?? []).map((check) => [
          check.collection,
          check.ok ? (check.detail ?? "ok") : "denied",
        ]),
      ),
    },
    preflight: report.preflight,
    issues: total,
    states: linearStates.map((state) => ({
      name: state.name,
      type: state.type,
    })),
    issuesByState: byState,
    creators: creators.size,
    creatorsNotMembers: notMembers.length,
    peopleNotMembers: notMembers.slice(0, 100),
    existingIssues,
    importedEarlier,
    freshTeam,
  };
  counts.planned = total;

  if (!teamFound) {
    const error = `No Linear team has the key ${teamKey}. Check the key, or set this team's identifier to the key your Linear team uses.`;

    pushError(report, error);

    return { stage: run.stage as ImportStage, status: "failed", error };
  }
  if (!freshTeam && !report.delta) {
    const error = `This team already has ${existingIssues - importedEarlier} issues that did not come from an import. Issue numbers can only be kept in an empty team: import into a new team whose identifier is ${teamKey}.`;

    pushError(report, error);

    return { stage: run.stage as ImportStage, status: "failed", error };
  }
  // A plan is its own outcome: it read the source and changed nothing here.
  if (report.dryRun) return { stage: "done", status: "planned" };

  await rememberCrosswalk(
    crosswalkKey(run, "team", discovered.team.id),
    run.teamId,
  );

  return { stage: "users", status: "running", cursor: null };
}

/** The team's estimate scale, as the list of names an imported estimate may take. */
const allowedEstimates = async (teamId: string) => {
  const team = await prisma.team.findUnique({
    where: { id: teamId },
    select: { estimateScale: true },
  });

  return scaleValues(normalizeScale(team?.estimateScale));
};

/**
 * The issues stage: pages of issues, each one written as it arrives. A parent or a relation
 * that names an issue not imported yet is parked in the mapping table and resolved by the
 * links stage. The cursor is saved after every page, so an interrupted run resumes where it
 * stopped, and an issue already mapped by an earlier run is skipped.
 */
async function issuesStage(
  run: ImportRun,
  apiKey: string,
  team: {
    id: string;
    key: string | null;
    slug: string;
    keyAliases: { key: string }[];
  },
  filter: LinearIssueFilter,
  counts: Counts,
  report: Report,
  deadline: number,
): Promise<Outcome> {
  const states = await getWorkflow(run.teamId);
  const byName = new Map(
    states.map((state) => [state.name.trim().toLowerCase(), state] as const),
  );
  const keys = teamIdentifiers(team);
  const members = await membersByEmail(run.teamId);
  const estimates = await allowedEstimates(run.teamId);
  // Where a Linear issue link in imported text should lead: the same issue, here.
  const workspace = run.workspaceId
    ? await prisma.workspace.findUnique({
        where: { id: run.workspaceId },
        select: { slug: true },
      })
    : null;
  const links = {
    origin: (process.env.AUTH_URL ?? "").replace(/\/$/, ""),
    workspaceSlug: workspace?.slug ?? "",
    teamKeys: keys,
    sourceUrl: sourceLinkUrl(
      run,
      (process.env.AUTH_URL ?? "").replace(/\/$/, ""),
      workspace?.slug ?? "",
    ),
  };
  const mapped = async (sourceId: string | undefined, type: string) => {
    if (!sourceId) return null;
    const key = crosswalkKey(run, type, sourceId);

    // The crosswalk is asked first: it outlives runs and does not depend on one being kept.
    const known = await crosswalkTarget(key);

    if (known) {
      const where = { id: known, teamId: run.teamId },
        select = { id: true };
      const belongs =
        type === "label"
          ? await prisma.label.findFirst({ where, select })
          : type === "state"
            ? await prisma.workflowStatus.findFirst({ where, select })
            : type === "cycle"
              ? await prisma.cycle.findFirst({ where, select })
              : type === "milestone"
                ? await prisma.milestone.findFirst({
                    where: { id: known, project: { teamId: run.teamId } },
                    select,
                  })
                : type === "project"
                  ? await prisma.project.findFirst({
                      where: {
                        id: known,
                        OR: [
                          { teamId: run.teamId },
                          { contributors: { some: { teamId: run.teamId } } },
                        ],
                      },
                      select,
                    })
                  : true;
      if (!belongs)
        throw new Error("Mapped " + type + " is outside the destination team");
      return known;
    }

    const id = await mappedId({
      teamId: run.teamId,
      runId: run.id,
      sourceId,
      targetType: type,
    });

    // What a run before the crosswalk made is kept in it from now on.
    if (id) await rememberCrosswalk(key, id);

    return id;
  };
  const labelIds = new Map<string, Promise<string>>();
  const projectIds = new Map<string, Promise<string>>();
  const cycleIds = new Map<string, Promise<string | null>>();

  /** An id for a name, created on first sight the way the CSV import creates it. */
  const labelId = (name: string) => {
    const key = name.toLowerCase();
    let work = labelIds.get(key);

    if (!work) {
      work = prisma.label
        .findFirst({
          where: { teamId: run.teamId, name },
          select: { id: true },
        })
        .then(async (row) => {
          if (row?.id) return row.id;
          const workspaceId = await teamWorkspaceId(run.teamId);

          return (
            await prisma.label.create({
              data: { workspaceId, teamId: run.teamId, name },
            })
          ).id;
        });
      labelIds.set(key, work);
    }

    return work;
  };
  const projectId = (name: string) => {
    const key = name.toLowerCase();
    let work = projectIds.get(key);

    if (!work) {
      work = prisma.project
        .findFirst({
          where: { teamId: run.teamId, name },
          select: { id: true },
        })
        .then(
          async (row) =>
            row?.id ??
            (
              await prisma.project.create({
                data: { teamId: run.teamId, name },
              })
            ).id,
        );
      projectIds.set(key, work);
    }

    return work;
  };
  const cycleId = (name: string) => {
    const key = name.toLowerCase();
    let work = cycleIds.get(key);

    if (!work) {
      work = prisma.cycle
        .findFirst({
          where: {
            teamId: run.teamId,
            name: { equals: name, mode: "insensitive" },
          },
          select: { id: true },
        })
        .then((row) => row?.id ?? null);
      cycleIds.set(key, work);
    }

    return work;
  };

  let after = run.cursor ?? undefined;
  const cursors = new Set<string>(after ? [after] : []);
  let more = true;
  const externals = new Map<string, Promise<string | null>>();

  do {
    const page = await fetchLinearIssuePage(apiKey, { after, filter });

    for (const node of page.nodes) {
      try {
        // A long thread, many files or many relations are paged in before the issue is written.
        for (const kind of [
          "comments",
          "attachments",
          "relations",
          "labels",
          "subscribers",
          "stateHistory",
        ] as const) {
          await completeChildren(apiKey, node, kind);
        }
        await importNode(
          run,
          node,
          {
            keys,
            states,
            byName,
            members,
            estimates,
            labelId,
            projectId,
            cycleId,
            mapped,
            links,
            apiKey,
            externals,
          },
          counts,
          report,
        );
      } catch (error) {
        if (
          retryAtOf(error) !== null ||
          (error instanceof Error && error.name === "LinearRateLimited")
        )
          throw error;
        pushError(
          report,
          `${node.identifier ?? node.title}: ${error instanceof Error ? error.message : "could not be imported"}`,
        );
      }
    }
    counts.issuesSeen = (counts.issuesSeen ?? 0) + page.nodes.length;
    after = nextLinearCursor(page, cursors);
    more = Boolean(after);
    if (more && (Date.now() > deadline || importBudget.getStore()?.waitUntil)) {
      return { stage: "issues", status: "running", cursor: after };
    }
  } while (more);

  return { stage: "links", status: "running", cursor: null };
}

type WorkflowRows = Awaited<ReturnType<typeof getWorkflow>>;

type NodeContext = {
  keys: string[];
  states: WorkflowRows;
  byName: Map<string, WorkflowRows[number]>;
  members: Map<string, string>;
  estimates: readonly string[];
  labelId: (name: string) => Promise<string>;
  projectId: (name: string) => Promise<string>;
  cycleId: (name: string) => Promise<string | null>;
  /** The row a Linear record became, in this run or an earlier one, if it was imported. */
  mapped: (
    sourceId: string | undefined,
    type: string,
  ) => Promise<string | null>;
  /** Where a Linear record link in imported text should lead. */
  links: {
    origin: string;
    workspaceSlug: string;
    teamKeys: readonly string[];
    sourceUrl: (
      kind: SourceRecordKind,
      sourceId: string,
    ) => Promise<string | null>;
  };
  /** Identities made this run for people the source named who are not users here. */
  externals: Map<string, Promise<string | null>>;
  /** The key for files Linear stores; it is only ever sent to Linear's upload host. */
  apiKey: string;
};

async function completeChildren(
  apiKey: string,
  node: LinearNode,
  kind: LinearChildKind,
) {
  const connection = node[kind];

  if (!connection?.pageInfo?.hasNextPage) return;
  if (!node.id) throw new Error(`Cannot page ${kind} without an issue ID`);
  const seen = new Set<string>();
  let after = nextLinearCursor(connection, seen);

  while (after) {
    const page = await fetchLinearIssueChildren(apiKey, node.id, kind, after);

    (connection.nodes as unknown[]).push(...page.nodes);
    after = nextLinearCursor(page, seen);
  }
}

function sourceHistory(node: LinearNode) {
  return (node.stateHistory?.nodes ?? []).map((span) => ({
    sourceId: span.id,
    stateId: span.stateId ?? null,
    name: span.state?.name ?? "Deleted status",
    type: span.state?.type ?? "unknown",
    startedAt: new Date(span.startedAt),
    endedAt: date(span.endedAt),
  }));
}

/**
 * One Linear issue, written once. Everything that needs only the issue itself comes along
 * here (state, people, dates, labels, project, cycle, comments, links); a parent or a relation
 * that names another issue is parked and resolved by the links stage.
 */
/**
 * The identity a person the source named has in this workspace, when they are not a user
 * here: one row per person, made on first sight and found after. Nothing else is made for
 * them (G04).
 */
async function externalIdentity(
  run: ImportRun,
  ctx: Pick<NodeContext, "externals">,
  who:
    | { id?: string | null; name?: string | null; email?: string | null }
    | null
    | undefined,
): Promise<string | null> {
  if (!run.workspaceId) return null;

  const sourceId = who?.id
    ? who.id
    : who?.email
      ? `email:${who.email.toLowerCase()}`
      : "unknown";
  let work = ctx.externals.get(sourceId);

  if (!work) {
    work = prisma.externalIdentity
      .upsert({
        where: {
          workspaceId_source_sourceId: {
            workspaceId: run.workspaceId,
            source: run.source,
            sourceId,
          },
        },
        create: {
          workspaceId: run.workspaceId,
          source: run.source,
          sourceId,
          name: who?.name ?? null,
          email: who?.email ?? null,
        },
        update: {},
        select: { id: true },
      })
      .then((row) => row.id);
    ctx.externals.set(sourceId, work);
  }

  return work;
}

async function importNode(
  run: ImportRun,
  node: LinearNode,
  ctx: NodeContext,
  counts: Counts,
  report: Report,
) {
  const identifier = node.identifier || undefined;
  // What names this issue in the mapping table: its identifier, else Linear's own id.
  const key = identifier ?? node.id ?? node.title;

  if (!identifier || !preservedNumber(identifier, ctx.keys)) {
    pushError(
      report,
      `${key}: identifier does not belong to this team, skipped to prevent renumbering`,
    );

    return;
  }
  const label = identifier ?? node.title;

  // An issue already here from an earlier run of this workspace may need what changed in
  // Linear since, rather than a second copy: `existing` is the one this node refreshes.
  let existing: { id: string } | null = null;

  if (identifier) {
    // The crosswalk outlives runs: what any run of this workspace made of this Linear issue,
    // and when Linear last changed it, as it was read then.
    const entry = (await crosswalkEntries(run, "issue", [identifier])).get(
      identifier,
    );
    const imported = entry?.targetId ?? null;

    if (node.id) {
      const known = await crosswalkTarget(
        crosswalkKey(run, "issueUuid", node.id),
      );

      if (known && known !== imported) {
        pushError(
          report,
          `${identifier}: source issue moved or changed identifier, manual reconciliation required`,
        );

        return;
      }
    }

    // The row this run itself wrote, when an interruption stopped it between an issue and the
    // rest of that issue.
    const own = await prisma.importMapping.findFirst({
      where: { runId: run.id, sourceId: identifier, targetType: "issue" },
      select: { targetId: true },
    });
    const earlier =
      own ??
      (imported
        ? { targetId: imported }
        : await prisma.importMapping.findFirst({
            where: {
              run: { teamId: run.teamId },
              sourceId: identifier,
              targetType: "issue",
            },
            select: { targetId: true },
          }));

    // A re-run, or a run after an interrupted one: the issue is already here.
    if (earlier) {
      const target = await prisma.issue.findFirst({
        where: {
          id: earlier.targetId,
          teamId: run.teamId,
          number: preservedNumber(identifier, ctx.keys) ?? -1,
        },
        select: { id: true, revision: true, description: true },
      });
      if (!target || (imported && imported !== earlier.targetId)) {
        pushError(
          report,
          `${identifier}: mapped issue no longer matches its destination team and number`,
        );
        return;
      }
      if (node.id && run.workspaceId && imported) {
        const mismatch = await prisma.sourceMapping.findFirst({
          where: {
            workspaceId: run.workspaceId,
            source: run.source,
            resourceType: "issueUuid",
            targetId: imported,
            sourceId: { not: node.id },
          },
          select: { id: true },
        });
        if (mismatch) {
          pushError(
            report,
            `${identifier}: Linear identifier reused by another issue`,
          );
          return;
        }
        await rememberCrosswalk(
          crosswalkKey(run, "issueUuid", node.id),
          imported,
        );
      }
      // Retry unresolved dependencies after another team has been imported.
      if (own || imported) await parkLinks(run, node, key, identifier);

      // The delta (2.14): changed in Linear after it was read here. Until somebody here has
      // edited the issue it is still the source's to change, so it is refreshed from this node
      // below, number and creator kept. After that a person decides, and it is left alone.
      if (imported && entry && !own) {
        const upstream = date(node.updatedAt);
        const stale = Boolean(
          upstream &&
          (!entry.sourceUpdatedAt || upstream > entry.sourceUpdatedAt),
        );

        if (stale) {
          if (target.revision === 0) existing = { id: imported };
          else {
            counts.conflicts = (counts.conflicts ?? 0) + 1;
            pushError(
              report,
              `${label} changed in Linear and was edited here; left as it is here`,
            );
          }
        }
      }

      if (imported && !existing && inlineMedia(target.description).length) {
        if (
          target.revision === 0 &&
          date(node.updatedAt)?.getTime() === entry?.sourceUpdatedAt?.getTime()
        )
          existing = { id: imported };
        else
          pushError(
            report,
            `${identifier}: inline pictures need manual recovery after a local edit`,
          );
      }
      if (!existing) {
        // This run's own work, redone after a pause or an interruption, is still this run's
        // work; an issue an earlier run made that needed nothing is one skipped.
        if (own) counts.issues = (counts.issues ?? 0) + 1;
        else counts.skipped = (counts.skipped ?? 0) + 1;

        // What an interruption left unfinished is finished now, never skipped (AT-03): the
        // comments and the files, each recognised by its Linear id so nothing is added twice.
        // Only an issue the crosswalk knows is touched: one made before it existed kept no
        // record of its children, and finishing those would repeat them.
        if (imported) {
          const history = sourceHistory(node);
          if (!target.revision && history.length)
            await prisma.issueStateHistory.createMany({
              data: history.map((span) => ({ ...span, issueId: target.id })),
              skipDuplicates: true,
            });
          await importComments(
            run,
            node,
            earlier.targetId,
            ctx,
            counts,
            report,
          );
          await importAttachments(
            run,
            node,
            earlier.targetId,
            ctx,
            counts,
            report,
            label,
          );
        }

        return;
      }
    }
  }
  // The column a Linear state became is found by Linear's own id first; its name is the
  // fallback. Triage and Duplicate are states here too, mapped onto the team's reserved ones,
  // so the coarse status and the column can never disagree (G09).
  const stateId = await ctx.mapped(node.state?.id, "state");
  const column =
    ctx.states.find((row) => row.id === stateId) ??
    ctx.byName.get((node.state?.name ?? "").toLowerCase());
  const type = stateTypeOf(node.state?.type) ?? column?.type ?? "backlog";
  const status = TYPE_TO_STATUS[type];
  const state = column ?? defaultForType(ctx.states, type);
  const estimateName = mapEstimate(
    node.estimate != null ? String(node.estimate) : "",
  );
  const estimate =
    estimateName !== "NONE" && ctx.estimates.includes(estimateName)
      ? estimateName
      : "NONE";

  if (estimateName !== "NONE" && estimate === "NONE") {
    pushError(
      report,
      `${label}: estimate ${node.estimate} is not on this team's scale, left empty`,
    );
  }
  const assigneeId = node.assignee?.email
    ? (ctx.members.get(node.assignee.email.toLowerCase()) ?? null)
    : null;
  const creatorMember = node.creator?.email
    ? ctx.members.get(node.creator.email.toLowerCase())
    : undefined;
  const creatorId = creatorMember ?? run.requestedById;
  // Who made it in Linear, when they are not a user here. The importing account only owns the
  // row because somebody has to; this says whose issue it is (G04). A source that names nobody
  // says so, rather than crediting the importer.
  const externalCreator = creatorMember
    ? null
    : node.creator?.name || node.creator?.email || "A deleted Linear account";
  const externalCreatorId = creatorMember
    ? null
    : await externalIdentity(run, ctx, node.creator);
  const labelIds: string[] = [];

  for (const item of node.labels?.nodes ?? []) {
    if (item.name)
      labelIds.push(
        (await ctx.mapped(item.id, "label")) ?? (await ctx.labelId(item.name)),
      );
  }
  // The project, cycle and milestone come through the mapping when the object stages imported
  // them; a project is still found (or created) by name when its stage did not bring it.
  const projectId =
    (await ctx.mapped(node.project?.id, "project")) ??
    (node.project?.name ? await ctx.projectId(node.project.name) : null) ??
    undefined;
  const milestoneId = await ctx.mapped(node.projectMilestone?.id, "milestone");
  const cycleName =
    node.cycle?.name ||
    (node.cycle?.number != null ? `Cycle ${node.cycle.number}` : "");
  const cycleId =
    (await ctx.mapped(node.cycle?.id, "cycle")) ??
    (cycleName ? await ctx.cycleId(cycleName) : null);

  if (cycleName && !cycleId) {
    pushError(
      report,
      `${label}: cycle "${cycleName}" not found, left unscheduled`,
    );
  }
  // What the project and the cycle became is kept in the crosswalk, by their Linear ids.
  if (node.project?.id && projectId) {
    await rememberCrosswalk(
      crosswalkKey(run, "project", node.project.id),
      projectId,
    );
  }
  if (node.cycle?.id && cycleId) {
    await rememberCrosswalk(crosswalkKey(run, "cycle", node.cycle.id), cycleId);
  }
  const inlineFiles: (ImportedMedia & {
    createdById: string;
    inline: boolean;
  })[] = [];
  // Whoever followed the issue in Linear follows it here, when they are a member. Nobody else
  // is added: a subscription is a person's choice, not the importer's.
  const followers = [
    ...new Set(
      (node.subscribers?.nodes ?? []).flatMap((subscriber) => {
        const userId = subscriber.email
          ? ctx.members.get(subscriber.email.toLowerCase())
          : undefined;

        return userId ? [userId] : [];
      }),
    ),
  ];

  const fields = {
    history: sourceHistory(node),
    subscriberIds: followers,
    title: node.title,
    description: await storeInlineMedia(
      run,
      await rewriteSourceLinks(node.description, ctx.links),
      ctx,
      counts,
      report,
      label,
      (asset) => {
        inlineFiles.push({
          ...asset,
          inline: true,
          createdById: run.requestedById,
        });
      },
      existing?.id,
    ),
    ...(inlineFiles.length ? { inlineFiles } : {}),
    status,
    priority: PRIORITY_BY_NUMBER[node.priority] ?? "NONE",
    ...(estimate !== "NONE" ? { estimate: estimate as Estimate } : {}),
    ...(node.dueDate ? { dueDate: new Date(node.dueDate) } : {}),
    assigneeId,
    ...(labelIds.length ? { labelIds } : {}),
    ...(projectId ? { projectId } : {}),
    ...(milestoneId ? { milestoneId } : {}),
    ...(cycleId ? { cycleId } : {}),
  };
  const number = preservedNumber(identifier, ctx.keys);
  let issue: { id: string };

  if (existing) {
    // A local edit is kept, unless an admin decided that the source's version stands.
    const editedHere =
      (
        await prisma.issue.findUnique({
          where: { id: existing.id },
          select: { revision: true },
        })
      )?.revision !== 0;
    const overwrite =
      editedHere &&
      node.id &&
      (await decisionOnRecord(run, [identifier, node.id])) === "take-source";

    if (overwrite) counts.overwritten = (counts.overwritten ?? 0) + 1;
    // The delta: refreshed from Linear as it is now, keeping its number and who made it.
    await updateImportedIssue(existing.id, {
      ...(overwrite ? { overwriteLocallyEdited: true } : {}),
      ...fields,
      workflowStatusId: state?.id ?? null,
      updatedAt: date(node.updatedAt),
      startedAt: date(node.startedAt),
      completedAt: date(node.completedAt),
      canceledAt: date(node.canceledAt),
      archivedAt: date(node.archivedAt),
      triageAt:
        state?.type === "triage" ? (date(node.createdAt) ?? new Date()) : null,
    });
    issue = existing;
    counts.updated = (counts.updated ?? 0) + 1;
    if (overwrite && node.id)
      // The decision did its work once; a later local edit is a local edit again.
      await prisma.reconciliationItem.updateMany({
        where: {
          workspaceId: run.workspaceId ?? undefined,
          source: run.source,
          decision: "take-source",
          sourceId: { in: [identifier, node.id] },
          run: { teamId: run.teamId, id: { not: run.id } },
        },
        data: { decision: "source-taken" },
      });
  } else if (number) {
    try {
      issue = await createImportedIssue(run.teamId, {
        ...fields,
        number,
        ...(run.workspaceId
          ? {
              source: {
                workspaceId: run.workspaceId,
                source: run.source,
                identifier,
                uuid: node.id,
              },
            }
          : {}),
        creatorId,
        externalCreator,
        externalCreatorId,
        workflowStatusId: state?.id ?? null,
        createdAt: date(node.createdAt),
        updatedAt: date(node.updatedAt),
        startedAt: date(node.startedAt),
        completedAt: date(node.completedAt),
        canceledAt: date(node.canceledAt),
        // Archived in Linear, archived here: kept and recoverable, never mixed with deleted work.
        archivedAt: date(node.archivedAt),
        // Only Linear's Triage state puts an issue in triage (ADR 0022).
        triageAt:
          state?.type === "triage" ? (date(node.createdAt) ?? new Date()) : null,
      });
      counts.preserved = (counts.preserved ?? 0) + 1;
    } catch (error) {
      if (!(error instanceof ConflictError)) throw error;
      // A number is an identity. An issue that cannot keep its own is left out and reported,
      // never imported under another one (G06).
      pushError(
        report,
        `${label} is already used in this team by another issue, so it was not imported`,
      );
      counts.collided = (counts.collided ?? 0) + 1;

      return;
    }
  } else {
    throw new Error("A Linear issue must preserve its original number");
  }
  if (!existing) counts.issues = (counts.issues ?? 0) + 1;
  if (node.archivedAt) counts.archived = (counts.archived ?? 0) + 1;

  if (identifier) {
    await rememberCrosswalk(
      crosswalkKey(run, "issue", identifier),
      issue.id,
      date(node.updatedAt),
    );
    await prisma.importMapping.upsert({
      where: { runId_sourceId: { runId: run.id, sourceId: identifier } },
      create: {
        runId: run.id,
        sourceId: identifier,
        targetType: "issue",
        targetId: issue.id,
      },
      update: { targetId: issue.id },
    });
  }
  await importComments(run, node, issue.id, ctx, counts, report);
  await importAttachments(run, node, issue.id, ctx, counts, report, label);
  await parkLinks(run, node, key, identifier);
}

/**
 * A parent or a relation that names an issue not imported yet is parked in the mapping table
 * and resolved by the links stage. Parking again is harmless: what is parked is not repeated.
 */
async function parkLinks(
  run: ImportRun,
  node: LinearNode,
  key: string,
  identifier: string | undefined,
) {
  const deferred: {
    runId: string;
    sourceId: string;
    targetType: string;
    targetId: string;
  }[] = [];

  if (node.parent?.identifier) {
    deferred.push({
      runId: run.id,
      sourceId: `parent:${key}`,
      targetType: "deferred-parent",
      targetId: node.parent.identifier,
    });
  }
  for (const relation of node.relations?.nodes ?? []) {
    const to = relation.relatedIssue?.identifier;

    if (!to) continue;
    deferred.push({
      runId: run.id,
      sourceId: `relation:${key}:${relation.type}:${to}`,
      targetType: "deferred-relation",
      targetId: JSON.stringify({
        from: identifier ?? null,
        type: relation.type,
        to,
      }),
    });
  }
  if (deferred.length) {
    await prisma.importMapping.createMany({
      data: deferred,
      skipDuplicates: true,
    });
  }
}

/** Comments, with their threads: top-level comments first, then the replies that point at them. */
/** Keep non-interactive source reactions separately, without impersonating an account. */
async function importReactions(
  reactions: LinearReactionNode[] | null | undefined,
  commentId: string,
  ctx: Pick<NodeContext, "members">,
  counts: Counts,
) {
  if (!reactions) return;
  const previous = await prisma.comment.findUniqueOrThrow({
    where: { id: commentId },
    select: {
      sourceReactions: true,
      updatedAt: true,
      reactions: { select: { emoji: true } },
    },
  });
  const distinct = new Set(previous.reactions.map((r) => r.emoji));
  const rows: { commentId: string; userId: string; emoji: string }[] = [];
  const history: { id: string; name: string; emoji: string }[] = [];
  for (const [i, reaction] of reactions.entries()) {
    const emoji = linearEmoji(reaction.emoji);
    const userId = reaction.user?.email
      ? ctx.members.get(reaction.user.email.toLowerCase())
      : undefined;
    if (
      emoji &&
      userId &&
      (distinct.size < MAX_DISTINCT_EMOJI || distinct.has(emoji))
    ) {
      rows.push({ commentId, userId, emoji });
      distinct.add(emoji);
    } else {
      history.push({
        id: reaction.id ?? commentId + "-" + i,
        name: reaction.user?.name?.trim() || "Unknown",
        emoji: emoji || reaction.emoji,
      });
    }
  }
  await prisma.$transaction(async (tx) => {
    if (rows.length)
      await tx.commentReaction.createMany({ data: rows, skipDuplicates: true });
    if (!isDeepStrictEqual(previous.sourceReactions, history))
      await tx.comment.updateMany({
        where: { id: commentId, updatedAt: previous.updatedAt },
        data: { sourceReactions: history, updatedAt: previous.updatedAt },
      });
  });
  counts.reactions = (counts.reactions ?? 0) + rows.length;
  counts.historicalReactions =
    (counts.historicalReactions ?? 0) + history.length;
}

async function importComments(
  run: ImportRun,
  node: LinearNode,
  issueId: string,
  ctx: Pick<NodeContext, "apiKey" | "links" | "members" | "externals">,
  counts: Counts,
  report: Report,
) {
  const list = [...(node.comments?.nodes ?? [])].sort((a, b) =>
    (a.createdAt ?? "").localeCompare(b.createdAt ?? ""),
  );
  // A comment an earlier attempt of this import already brought is kept, not repeated, and
  // still names the comment it replies to (AT-03). Each is recognised by its Linear id.
  const commentSources = await crosswalkEntries(
    run,
    "comment",
    list.flatMap((comment) => (comment.id ? [comment.id] : [])),
  );
  const kept = new Map(
    [...commentSources].map(([id, entry]) => [id, entry.targetId] as const),
  );
  const localIds = new Map(
    kept.size
      ? (
          await prisma.comment.findMany({
            where: { issueId, id: { in: [...kept.values()] } },
            select: { id: true, updatedAt: true, body: true },
          })
        ).map((c) => [c.id, c] as const)
      : [],
  );
  const ids = new Map([...kept].filter(([, id]) => localIds.has(id)));
  // Order by dependency, including replies to replies on different pages.
  const children = new Map<string, typeof list>();
  const allIds = new Set(list.map((c) => c.id));
  const ordered: typeof list = [];

  for (const c of list) {
    const parent = c.parent?.id;

    if (!parent || !allIds.has(parent) || ids.has(parent)) ordered.push(c);
    else {
      const waiting = children.get(parent) ?? [];

      waiting.push(c);
      children.set(parent, waiting);
    }
  }
  for (const c of ordered) {
    if (c.id && children.has(c.id)) {
      ordered.push(...children.get(c.id)!);
      children.delete(c.id);
    }
  }
  for (const unresolved of children.values()) ordered.push(...unresolved);
  for (const comment of ordered) {
    if (!comment.id) {
      pushError(
        report,
        `${node.identifier}: skipped a comment without a stable source ID`,
      );
      continue;
    }
    if (kept.has(comment.id) && !ids.has(comment.id)) {
      pushError(
        report,
        `${node.identifier}: comment ${comment.id} belongs to a different issue`,
      );
      continue;
    }
    const localId = ids.get(comment.id);
    const previous = localId ? localIds.get(localId) : undefined;
    const previousDate = commentSources.get(comment.id)?.sourceUpdatedAt;
    const upstream = date(comment.updatedAt) ?? date(comment.createdAt);
    if (localId) {
      const changed = previousDate && upstream && upstream > previousDate;
      const repair = previous && inlineMedia(previous.body).length > 0;
      if (
        !previous ||
        (!changed && !repair) ||
        !previousDate ||
        !upstream ||
        previous.updatedAt.getTime() !== previousDate.getTime() ||
        upstream < previousDate
      ) {
        if (changed || repair)
          pushError(
            report,
            `${node.identifier}: comment ${comment.id} requires review. Preserved the local copy.`,
          );
        counts.commentsKept = (counts.commentsKept ?? 0) + 1;
        await importReactions(comment.reactions, localId, ctx, counts);
        continue;
      }
    }
    const parentId = comment.parent?.id
      ? ids.get(comment.parent.id)
      : undefined;
    const authorId = comment.user?.email
      ? ctx.members.get(comment.user.email.toLowerCase())
      : undefined;
    const externalAuthorId = authorId
      ? null
      : await externalIdentity(run, ctx, comment.user);
    const sourceAuthorName = authorId
      ? null
      : comment.user?.name?.trim() || "Unknown";
    if (comment.parent?.id && !parentId)
      pushError(
        report,
        `${node.identifier}: comment ${comment.id} has an unavailable parent`,
      );
    const inline: ImportedMedia[] = [];
    const body = await storeInlineMedia(
      run,
      await rewriteSourceLinks(comment.body, ctx.links),
      ctx,
      counts,
      report,
      `${node.identifier ?? "an issue"} comment`,
      (asset) => {
        inline.push(asset);
      },
      issueId,
    );
    const key = crosswalkKey(run, "comment", comment.id);
    const metadata = {
      editedAt: date(comment.editedAt) ?? null,
      resolvedAt: date(comment.resolvedAt) ?? null,
      resolvingUserId: comment.resolvingUser?.email
        ? (ctx.members.get(comment.resolvingUser.email.toLowerCase()) ?? null)
        : null,
      resolvingCommentId: null,
    };
    const created = await prisma.$transaction(async (tx) => {
      const saved = previous
        ? await tx.comment.update({
            where: { id: previous.id, issueId, updatedAt: previous.updatedAt },
            data: {
              body,
              ...metadata,
              updatedAt: upstream ?? previous.updatedAt,
            },
          })
        : await tx.comment.create({
            data: {
              issueId,
              authorId: authorId ?? run.requestedById,
              ...metadata,
              externalAuthorId,
              sourceAuthorName,
              updatedAt:
                date(comment.updatedAt) ?? date(comment.createdAt) ?? undefined,
              body,
              ...(comment.createdAt
                ? { createdAt: new Date(comment.createdAt) }
                : {}),
              ...(parentId ? { parentId } : {}),
            },
          });

      if (inline.length)
        await tx.attachment.createMany({
          data: inline.map((asset) => ({
            ...asset,
            issueId,
            inline: true,
            createdById: run.requestedById,
          })),
        });
      if (key) {
        if (previous)
          await tx.sourceMapping.update({
            where: {
              workspaceId_source_resourceType_sourceId: key,
              targetId: saved.id,
            },
            data: { sourceUpdatedAt: upstream },
          });
        else
          await tx.sourceMapping.create({
            data: { ...key, targetId: saved.id, sourceUpdatedAt: upstream },
          });
      }

      return saved;
    });

    if (comment.id) ids.set(comment.id, created.id);
    await importReactions(comment.reactions, created.id, ctx, counts);
    if (previous) counts.commentsUpdated = (counts.commentsUpdated ?? 0) + 1;
    else counts.comments = (counts.comments ?? 0) + 1;
  }
  // Replies can appear on later pages. Link only after the thread has stable local IDs.
  for (const comment of ordered) {
    if (!comment.id || !comment.resolvingComment?.id || !comment.resolvedAt)
      continue;
    const id = ids.get(comment.id);
    const updatedAt = date(comment.updatedAt) ?? date(comment.createdAt);
    const reply = ids.get(comment.resolvingComment.id);
    if (!id || !reply || !updatedAt || id === reply) {
      pushError(
        report,
        `${node.identifier}: unavailable resolution for comment ${comment.id}`,
      );
      continue;
    }
    await prisma.comment.updateMany({
      where: {
        id,
        issueId,
        updatedAt,
        resolvedAt: new Date(comment.resolvedAt),
        resolvingCommentId: null,
      },
      data: { resolvingCommentId: reply, updatedAt },
    });
  }
}

/**
 * Attachments, written as Linear has them. A file Linear stores is downloaded into object storage
 * and attached to the issue; a link somebody pasted stays a link, with Linear's own title and no
 * fetch. A file that cannot be fetched stays a link too and the report says so, so nothing an
 * issue had is lost.
 */
async function importAttachments(
  run: ImportRun,
  node: LinearNode,
  issueId: string,
  ctx: NodeContext,
  counts: Counts,
  report: Report,
  label: string,
) {
  for (const attachment of node.attachments?.nodes ?? []) {
    if (!attachment.url) continue;
    if (!/^https?:\/\//i.test(attachment.url)) {
      pushError(report, `${label}: unsupported attachment URL`);
      continue;
    }

    if (
      isLinearFile(attachment) &&
      (await importFile(run, issueId, attachment, ctx, counts, report, label))
    ) {
      continue;
    }
    // A link an earlier attempt of this import already added is kept, not repeated (AT-03).
    const key = crosswalkKey(run, "attachment", attachment.id);

    if (attachment.id && (await crosswalkTarget(key))) {
      counts.linksKept = (counts.linksKept ?? 0) + 1;
      continue;
    }
    await prisma.$transaction(async (tx) => {
      const link = await tx.issueLink.create({
        data: {
          issueId,
          kind: linkKind(attachment.url),
          url: attachment.url,
          title: (attachment.title ?? "").slice(0, 180),
          description: (attachment.subtitle ?? "").slice(0, 280),
        },
        select: { id: true },
      });

      if (key)
        await tx.sourceMapping.create({ data: { ...key, targetId: link.id } });
    });
    counts.links = (counts.links ?? 0) + 1;
  }
}

/** One file Linear stores, put into object storage and attached. `false` when it stays a link. */
/**
 * The pictures Linear stores inside a text, brought into object storage so the text keeps
 * reading after the move (AT-01). They are kept apart from attachment files. Without a store
 * the addresses stay as they are and the report says so once; a picture that cannot be fetched
 * stays on Linear and is said.
 */
async function storeInlineMedia(
  run: ImportRun,
  text: string,
  ctx: Pick<NodeContext, "apiKey">,
  counts: Counts,
  report: Report,
  label: string,
  register: (asset: ImportedMedia) => void | Promise<void>,
  issueId?: string,
): Promise<string> {
  return bringInlineMedia({
    reuse: issueId
      ? async (name) => {
          const previous = await prisma.attachment.findFirst({
            where: { name, issueId, inline: true },
            orderBy: { createdAt: "desc" },
          });
          return previous && (await storedMediaMatches(previous)) !== false
            ? previous.url
            : null;
        }
      : undefined,
    register: async (asset) => {
      await register(asset);

      return asset.url;
    },
    text,
    apiKey: ctx.apiKey,
    keyPrefix: `verk/${run.teamId}`,
    label,
    counts,
    report,
    say: (message) => pushError(report, message),
  });
}

async function importFile(
  run: ImportRun,
  issueId: string,
  attachment: LinearAttachmentNode,
  ctx: NodeContext,
  counts: Counts,
  report: Report,
  label: string,
): Promise<boolean> {
  if (!attachment.id) return false;

  const key = crosswalkKey(run, "file", attachment.id);

  const priorId = await crosswalkTarget(key);
  const previous = priorId
    ? await prisma.attachment.findFirst({ where: { id: priorId, issueId } })
    : null;
  if (priorId && !previous)
    throw new Error("Attachment is mapped to another issue");
  if (previous && (await storedMediaMatches(previous)) !== false) {
    counts.files = (counts.files ?? 0) + 1;
    return true;
  }
  // Without a store there is nowhere for a file to go. Said once a run, not once a file.
  if (!objectStorageConfigured()) {
    if (!report.filesNeedStorage) {
      report.filesNeedStorage = true;
      pushError(
        report,
        `Files stay links: ${storageUnavailableMessage("file attachments")}`,
      );
    }

    return false;
  }
  // A file an earlier run of this team already stored is kept as it is.
  const seen = await mappedId({
    teamId: run.teamId,
    runId: run.id,
    sourceId: attachment.id,
    targetType: "attachment",
  });

  if (
    !previous &&
    seen &&
    (await prisma.attachment.findFirst({
      where: { id: seen, issueId },
      select: { id: true },
    }))
  ) {
    await rememberCrosswalk(key, seen);
    counts.files = (counts.files ?? 0) + 1;

    return true;
  }
  const name = linearFileName(attachment);
  const sourceId = attachment.id;
  let orphan: string | undefined;

  try {
    const file = await fetchLinearFile(ctx.apiKey, attachment);
    const hash = createHash("sha256").update(file.bytes).digest("hex");
    if (previous?.contentHash && hash !== previous.contentHash)
      throw new Error("Source digest differs from original file");
    const stored = await putObject(
      `verk/${run.teamId}/${issueId}/${name}`,
      file.bytes,
      {
        contentType: file.contentType,
        addRandomSuffix: true,
      },
    );
    orphan = stored.url;
    await prisma.$transaction(async (tx) => {
      if (previous) {
        await tx.attachment.update({
          where: { id: previous.id, issueId, url: previous.url },
          data: {
            url: stored.url,
            contentType: file.contentType,
            size: file.bytes.length,
            contentHash: hash,
            sourceId: attachment.id,
            sourceUrl: attachment.url,
          },
        });
        return;
      }
      const created = await tx.attachment.create({
        data: {
          issueId,
          url: stored.url,
          name,
          size: file.bytes.byteLength,
          contentHash: createHash("sha256").update(file.bytes).digest("hex"),
          contentType: file.contentType,
          createdById: run.requestedById,
          sourceId: attachment.id,
          sourceUrl: attachment.url,
        },
        select: { id: true },
      });

      if (key)
        await tx.sourceMapping.create({
          data: { ...key, targetId: created.id },
        });
      await tx.importMapping.upsert({
        where: { runId_sourceId: { runId: run.id, sourceId } },
        create: {
          runId: run.id,
          sourceId,
          targetType: "attachment",
          targetId: created.id,
        },
        update: { targetId: created.id },
      });
    });
    orphan = undefined;
    counts.files = (counts.files ?? 0) + 1;

    return true;
  } catch (error) {
    if (
      orphan &&
      !(await prisma.attachment.findFirst({
        where: { url: orphan, issueId },
        select: { id: true },
      }))
    )
      await deleteObject(orphan).catch(() => undefined);
    if (previous) {
      pushError(
        report,
        `${label}: failed to recover ${name}. ${error instanceof Error ? error.message : "File unavailable"}`,
      );
      return true;
    }
    if (await crosswalkTarget(key)) {
      counts.files = (counts.files ?? 0) + 1;
      return true;
    }
    pushError(
      report,
      `${label}: file "${name}" kept as a link (${error instanceof Error ? error.message : "it could not be fetched"})`,
    );

    return false;
  }
}

/** A stored edge as JSON, or an empty object when it cannot be read. */
function parseEdge(text: string) {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

/**
 * The links stage: the parents and relations parked by the issues stage, now that every
 * issue exists. Each one is resolved through the mapping table and removed once applied.
 */
/**
 * The run checks its own work against the source before it ends (2.29): every issue Linear has
 * for the team, against every issue an import of this workspace brought over from it. What is
 * missing here, changed in Linear since it was read, or no longer among the team's issues there
 * (moved to another team, or deleted) is written into the report and its errors, so such a run
 * never reads as a clean import. Nothing is changed here: reconciliation says what is true, and
 * a person decides what to do about it.
 */
async function reconcileStage(
  run: ImportRun,
  apiKey: string,
  teamKey: string,
  filter: LinearIssueFilter,
  report: Report,
  deadline: number,
): Promise<Outcome> {
  const seen = new Set<string>();
  const cursors = new Set<string>(run.cursor ? [run.cursor] : []);
  const pending = new Set<string>();
  const missingHere: string[] = [];
  const changedUpstream: string[] = [];
  let sourceIssues = 0;
  let imported = 0;
  let changed = 0;
  let after = run.cursor ?? undefined;

  if (after) {
    const previous = await prisma.importMapping.findMany({
      where: { runId: run.id, targetType: "reconciliation" },
      select: { sourceId: true, targetId: true },
    });

    for (const row of previous) {
      const identifier = row.sourceId.slice("check:".length);

      seen.add(identifier);
      sourceIssues++;
      if (row.targetId === "missing") missingHere.push(identifier);
      else imported++;
      if (row.targetId === "changed") {
        changedUpstream.push(identifier);
        changed++;
      }
    }
  }

  do {
    const page = await fetchLinearIssueRefs(apiKey, { after, filter });
    const here = await crosswalkEntries(
      run,
      "issue",
      page.nodes.flatMap((node) => (node.identifier ? [node.identifier] : [])),
    );

    const identities = await crosswalkEntries(
      run,
      "issueUuid",
      page.nodes.flatMap((node) => (node.id ? [node.id] : [])),
    );
    for (const node of page.nodes) {
      const identifier = node.identifier;

      if (!identifier)
        throw new Error("Source check returned an issue without an identifier");
      if (seen.has(identifier)) continue;
      sourceIssues += 1;
      seen.add(identifier);
      pending.add(identifier);

      const entry = here.get(identifier);

      if (
        !entry ||
        (node.id && identities.get(node.id)?.targetId !== entry.targetId)
      ) {
        missingHere.push(identifier);
        continue;
      }
      imported += 1;

      const upstream = date(node.updatedAt);

      // Changed in Linear after the import read the issue: what is here is out of date.
      if (
        upstream &&
        (!entry.sourceUpdatedAt || upstream > entry.sourceUpdatedAt)
      ) {
        changed += 1;
        changedUpstream.push(identifier);
      }
    }
    after = nextLinearCursor(page, cursors);
    if (
      after &&
      (Date.now() >= deadline || importBudget.getStore()?.waitUntil)
    ) {
      const missing = new Set(missingHere);
      const stale = new Set(changedUpstream);
      const ids = Array.from(pending);

      for (let i = 0; i < ids.length; i += 1000) {
        await prisma.importMapping.createMany({
          data: ids.slice(i, i + 1000).map((id) => ({
            runId: run.id,
            sourceId: `check:${id}`,
            targetType: "reconciliation",
            targetId: missing.has(id)
              ? "missing"
              : stale.has(id)
                ? "changed"
                : "ok",
          })),
          skipDuplicates: true,
        });
      }

      return { stage: "reconcile", status: "running", cursor: after };
    }
  } while (after);

  const goneUpstream = (await crosswalkSourceIds(run, "issue", `${teamKey}-`))
    .filter((identifier) => !seen.has(identifier))
    .sort();
  // Each divergence gets one disposition on the run. What an admin decided about a record on
  // an earlier run holds: a record kept as it is here is acknowledged, not out of date.
  const judged = await judgeDivergences(run, teamKey, apiKey, {
    missing: missingHere,
    changed: changedUpstream,
    gone: goneUpstream,
  });
  const outstanding = (ids: string[], acknowledged: Set<string>) =>
    ids.filter((id) => !acknowledged.has(id));
  const stillChanged = outstanding(changedUpstream, judged.acknowledged);
  const stillGone = outstanding(goneUpstream, judged.acknowledged);
  const result: Reconciliation = {
    checkedAt: new Date().toISOString(),
    sourceIssues,
    imported,
    missing: missingHere.length,
    changed: stillChanged.length,
    conflicts: judged.conflicts,
    gone: stillGone.length,
    moved: judged.moved,
    deleted: judged.deleted,
    acknowledged: judged.acknowledged.size,
    clean:
      !report.errors?.length &&
      !missingHere.length &&
      !stillChanged.length &&
      !stillGone.length,
    missingHere: missingHere.slice(0, RECONCILE_EXAMPLES),
    changedUpstream: stillChanged.slice(0, RECONCILE_EXAMPLES),
    goneUpstream: stillGone.slice(0, RECONCILE_EXAMPLES),
  };

  report.reconciliation = result;

  const first = (identifiers: string[]) => identifiers.slice(0, 5).join(", ");

  if (result.missing) {
    pushError(
      report,
      `${result.missing} issues are in Linear and were never imported here (for example ${first(missingHere)})`,
    );
  }
  if (result.conflicts) {
    pushError(
      report,
      `${result.conflicts} issues changed in Linear after somebody edited them here. Decide for each whether the source's version or the local one stands (${first(stillChanged)})`,
      { kind: "conflict", count: result.conflicts },
    );
  }
  if (result.changed > result.conflicts) {
    pushError(
      report,
      `${result.changed - result.conflicts} issues changed in Linear after they were imported, so what is here is out of date (for example ${first(stillChanged)})`,
    );
  }
  if (result.gone) {
    pushError(
      report,
      `${result.gone} imported issues are no longer among this team's issues in Linear: ${result.moved} moved to another team, ${result.deleted} deleted there, the rest no longer readable with this key (for example ${first(stillGone)})`,
    );
  }

  return finished(report);
}

/** How many gone issues one check asks the source about; the rest stay gone, unsaid. */
const GONE_LOOKUP_LIMIT = 500;

/**
 * The latest decision an admin made about a source record on an earlier run of this team, or
 * null. A decision that has done its work (`source-taken`) is no longer a decision.
 */
async function decisionOnRecord(run: ImportRun, ids: string[]) {
  if (!run.workspaceId || !ids.length) return null;
  const row = await prisma.reconciliationItem.findFirst({
    where: {
      workspaceId: run.workspaceId,
      source: run.source,
      decision: { in: ["take-source", "keep-local"] },
      sourceId: { in: ids },
      run: { teamId: run.teamId, id: { not: run.id } },
    },
    orderBy: { decidedAt: "desc" },
    select: { decision: true },
  });

  return row?.decision ?? null;
}

type Divergence = {
  sourceId: string;
  disposition: string;
  detail?: Record<string, string | null>;
};

/**
 * Gives each divergence of a check one disposition and writes it on the run:
 *
 * - `missing`: in the source, never imported here.
 * - `changed`: changed upstream, untouched here, so what is here is out of date.
 * - `conflict`: changed upstream and edited here. An admin decides each of these.
 * - `moved`: the source moved it to another team; `deleted`: the source no longer has it,
 *   or no longer shows it to this key. `gone`: the source could not say.
 *
 * A record an admin decided to keep as it is here on an earlier run is acknowledged: it is not
 * counted as out of date, so a check can come out clean over a decision somebody made on purpose.
 */
async function judgeDivergences(
  run: ImportRun,
  teamKey: string,
  apiKey: string,
  found: { missing: string[]; changed: string[]; gone: string[] },
) {
  const none = { conflicts: 0, moved: 0, deleted: 0, acknowledged: new Set<string>() };

  if (
    !run.workspaceId ||
    (!found.missing.length && !found.changed.length && !found.gone.length)
  )
    return none;
  const identifiers = [...new Set([...found.changed, ...found.gone])];
  const entries = await crosswalkEntries(run, "issue", identifiers);
  const localIds = [
    ...new Set(
      [...entries.values()].flatMap((entry) =>
        entry.targetId ? [entry.targetId] : [],
      ),
    ),
  ];
  const uuidRows: { sourceId: string; targetId: string }[] = localIds.length
    ? await prisma.sourceMapping.findMany({
        where: {
          workspaceId: run.workspaceId,
          source: run.source,
          resourceType: "issueUuid",
          targetId: { in: localIds },
        },
        select: { sourceId: true, targetId: true },
      })
    : [];
  const local: { id: string; revision: number }[] = localIds.length
    ? await prisma.issue.findMany({
        where: { id: { in: localIds } },
        select: { id: true, revision: true },
      })
    : [];
  const uuidOf = new Map(uuidRows.map((row) => [row.targetId, row.sourceId]));
  const editedHere = new Set(
    local.filter((row) => row.revision > 0).map((row) => row.id),
  );
  const uuidBehind = (identifier: string) => {
    const localId = entries.get(identifier)?.targetId;

    return localId ? uuidOf.get(localId) : undefined;
  };
  const kept = new Set(
    (
      await prisma.reconciliationItem.findMany({
        where: {
          workspaceId: run.workspaceId,
          source: run.source,
          decision: "keep-local",
          sourceId: { in: [...identifiers, ...uuidOf.values()] },
          run: { teamId: run.teamId, id: { not: run.id } },
        },
        select: { sourceId: true },
      })
    ).map((row) => row.sourceId),
  );
  const acknowledged = new Set(
    identifiers.filter((identifier) => {
      const uuid = uuidBehind(identifier);

      return kept.has(identifier) || (uuid ? kept.has(uuid) : false);
    }),
  );

  // Where a gone issue is now, for the first few hundred: the source answers only for the
  // ones it still has and this key can see.
  const whereNow = new Map<
    string,
    { identifier: string | null; teamKey: string | null }
  >();
  const toAsk = found.gone
    .slice(0, GONE_LOOKUP_LIMIT)
    .flatMap((identifier) => {
      const uuid = uuidBehind(identifier);

      return uuid ? [{ identifier, uuid }] : [];
    });

  for (let i = 0; i < toAsk.length; i += 50) {
    try {
      for (const node of await lookupLinearIssues(
        apiKey,
        toAsk.slice(i, i + 50).map((asked) => asked.uuid),
      ))
        whereNow.set(node.id, {
          identifier: node.identifier,
          teamKey: node.teamKey,
        });
    } catch (error) {
      // A wait Linear asked for is honoured; anything else leaves the rest simply gone.
      if (error instanceof LinearRateLimited) throw error;
      break;
    }
  }

  let conflicts = 0;
  let moved = 0;
  let deleted = 0;
  const items: Divergence[] = [];

  for (const identifier of found.missing)
    items.push({ sourceId: identifier, disposition: "missing" });
  for (const identifier of found.changed) {
    const localId = entries.get(identifier)?.targetId;
    const conflict = Boolean(localId && editedHere.has(localId));

    if (conflict && !acknowledged.has(identifier)) conflicts += 1;
    items.push({
      sourceId: identifier,
      disposition: conflict ? "conflict" : "changed",
    });
  }
  for (const identifier of found.gone) {
    const uuid = uuidBehind(identifier);
    const at = uuid ? whereNow.get(uuid) : undefined;

    if (at) {
      if (!acknowledged.has(identifier)) moved += 1;
      items.push({
        sourceId: identifier,
        disposition: "moved",
        detail: { toTeamKey: at.teamKey, toIdentifier: at.identifier },
      });
    } else if (uuid) {
      if (!acknowledged.has(identifier)) deleted += 1;
      items.push({ sourceId: identifier, disposition: "deleted" });
    } else items.push({ sourceId: identifier, disposition: "gone" });
  }

  for (const item of items)
    await prisma.reconciliationItem.upsert({
      where: {
        runId_sourceId: { runId: run.id, sourceId: item.sourceId },
      },
      create: {
        runId: run.id,
        workspaceId: run.workspaceId,
        teamId: run.teamId,
        source: run.source,
        sourceId: item.sourceId,
        disposition: item.disposition,
        detail: item.detail ?? undefined,
      },
      // A second check of the same run moves the item; a decision on it stays.
      update: { disposition: item.disposition },
    });
  return { conflicts, moved, deleted, acknowledged };
}

/**
 * The divergences a check of a run recorded, for an admin to decide on.
 */
export async function listReconciliationItems(
  teamId: string,
  runId: string,
  role: Role,
  take = 100,
) {
  assertRole(role, "ADMIN");

  return prisma.reconciliationItem.findMany({
    where: { runId, run: { teamId } },
    orderBy: [{ disposition: "asc" }, { sourceId: "asc" }],
    take: Math.min(500, Math.max(1, take)),
    select: {
      id: true,
      sourceId: true,
      disposition: true,
      detail: true,
      decision: true,
      decidedAt: true,
      note: true,
    },
  });
}

/**
 * An admin's decision about one divergent record: the source's version (`take-source`) or
 * the local one (`keep-local`). The next import of the record reads it. `take-source` lets
 * the import overwrite a local edit, and keeps the row as it was here first. `keep-local`
 * makes the next check count the record as acknowledged instead of out of date.
 */
export async function decideReconciliationItem(
  teamId: string,
  runId: string,
  actor: { id: string; role: Role },
  input: { sourceId: string; decision: "take-source" | "keep-local"; note: string },
) {
  assertRole(actor.role, "ADMIN");
  const note = input.note.trim();

  if (!note || note.length > 2000 || !input.sourceId)
    throw new AuthError(
      "Enter a decision note of up to 2,000 characters",
      "BAD_REQUEST",
      400,
    );
  if (input.decision !== "take-source" && input.decision !== "keep-local")
    throw new AuthError("Unknown decision", "BAD_REQUEST", 400);
  const item = await prisma.$transaction(async (tx) => {
    const row = await tx.reconciliationItem.findUnique({
      where: {
        runId_sourceId: { runId, sourceId: input.sourceId },
      },
      include: { run: { select: { teamId: true, status: true } } },
    });

    if (!row || row.run.teamId !== teamId)
      throw new AuthError("Reconciliation item not found", "NOT_FOUND", 404);
    if (row.run.status !== "completed" && row.run.status !== "partial")
      throw new AuthError(
        "Decide once this import has finished",
        "CONFLICT",
        409,
      );
    let localSnapshot: Prisma.InputJsonValue | undefined;

    if (input.decision === "take-source" && row.disposition === "conflict") {
      // The local version is kept with the decision, so choosing the source's loses nothing.
      const localId = await crosswalkTarget(
        crosswalkKey(row, "issue", row.sourceId),
      );
      const local = localId
        ? await tx.issue.findUnique({ where: { id: localId } })
        : null;

      if (local)
        localSnapshot = JSON.parse(
          JSON.stringify(local),
        ) as Prisma.InputJsonValue;
    }
    return tx.reconciliationItem.update({
      where: { id: row.id },
      data: {
        decision: input.decision,
        decidedById: actor.id,
        decidedAt: new Date(),
        note,
        ...(localSnapshot !== undefined ? { localSnapshot } : {}),
      },
      select: { id: true, sourceId: true, decision: true },
    });
  });
  await recordAudit({
    teamId,
    actor: { id: actor.id },
    action: "import.reconciliation_decided",
    targetType: "issue",
    targetId: input.sourceId,
    summary: `Decided to ${input.decision === "take-source" ? "take the source's version" : "keep the local version"} for ${input.sourceId}`,
    metadata: { runId, decision: input.decision },
  });
  return item;
}

/**
 * Where a link to another source record leads once that record is here, or null when the
 * crosswalk does not know it. Only a proven mapping rewrites a link.
 */
function sourceLinkUrl(run: ImportRun, origin: string, workspaceSlug: string) {
  return async (
    kind: SourceRecordKind,
    sourceId: string,
  ): Promise<string | null> => {
    if (!origin || !workspaceSlug || !run.workspaceId) return null;
    const base = `${origin}/${workspaceSlug}`;

    if (kind === "issue") {
      // An issue link leads to the issue's identifier, wherever its team lives in the workspace.
      const id = await crosswalkTarget(crosswalkKey(run, "issueUuid", sourceId));
      const issue = id
        ? await prisma.issue.findUnique({
            where: { id },
            select: { number: true, team: { select: { key: true } } },
          })
        : null;

      return issue?.team.key
        ? `${base}/issue/${issue.team.key.toUpperCase()}-${issue.number}`
        : null;
    }
    const id = await crosswalkTarget(crosswalkKey(run, kind, sourceId));

    return id ? `${base}/${kind}/${id}` : null;
  };
}

/** What an exception is about, so a person or a tool can act on it without parsing the text. */
type ExceptionDetail = Record<string, string | number | boolean | null>;

/** An error that carries the detail of what it is about, for the handler that records it. */
type Fault = Error & { detail?: ExceptionDetail };

/** A relationship the source has and the importer cannot carry, said with both ids. */
function unsupported(
  message: string,
  detail: ExceptionDetail,
): Fault {
  const fault = new Error(message) as Fault;

  fault.detail = detail;
  return fault;
}

/**
 * The local issue a source identifier became: this run's own mapping first, then the
 * crosswalk, which knows what an earlier import of another team brought into the workspace.
 */
async function sourceIssueId(run: ImportRun, identifier: string) {
  return (
    (
      await prisma.importMapping.findFirst({
        where: { runId: run.id, sourceId: identifier, targetType: "issue" },
        select: { targetId: true },
      })
    )?.targetId ?? (await crosswalkTarget(crosswalkKey(run, "issue", identifier)))
  );
}

/**
 * Links a sub-issue to its parent. A parent in another team is not linked — a sub-issue
 * changes its parent's issue — and is reported with both ids. A child somebody has edited
 * here is left as it is rather than changed under them.
 */
async function linkParent(
  run: ImportRun,
  teamId: string,
  counts: Counts,
  report: Report,
  child: string,
  childId: string,
  parent: string,
  parentId: string,
) {
  const parentTeam = (
    await prisma.issue.findUnique({
      where: { id: parentId },
      select: { teamId: true },
    })
  )?.teamId;

  if (parentTeam && parentTeam !== teamId) {
    pushError(
      report,
      `${child}: parent ${parent} is in another team, left as a top-level issue`,
      { kind: "unsupported-parent", from: child, to: parent },
    );
    return;
  }
  await assertValidParent(teamId, childId, parentId);
  const row = await prisma.issue.findFirst({
    where: { id: childId, teamId },
    select: { parentId: true, updatedAt: true, revision: true },
  });

  if (!row) throw new Error("Child issue is missing");
  if (row.parentId !== parentId) {
    if (row.revision !== 0)
      throw new Error("Parent left unchanged after a local edit");
    // Importing a source edge is silent and preserves the source revision and clock.
    await prisma.issue.update({
      where: { id: childId, teamId, revision: 0 },
      data: { parentId, updatedAt: row.updatedAt },
    });
  }
  counts.parents = (counts.parents ?? 0) + 1;
}

/** Links one relation between two issues that are both here. */
async function linkRelation(
  run: ImportRun,
  teamId: string,
  counts: Counts,
  report: Report,
  from: string,
  fromId: string,
  linearType: string,
  type: string,
  to: string,
  toId: string,
) {
  await relationsService.addRelation(
    teamId,
    fromId,
    { toIssueId: toId, type: type as never },
    run.requestedById,
    run.workspaceId ?? undefined,
    { replay: true },
  );
  counts.relations = (counts.relations ?? 0) + 1;
}

/**
 * Parks a relationship whose other end is not in this workspace yet. The other issue's team
 * may be imported later; the edge is retried after every import of the workspace ends and
 * linked once both ends exist here. The same edge parked twice is one row.
 */
async function parkEdge(
  run: ImportRun,
  type: string,
  from: string,
  to: string,
  counts: Counts,
) {
  if (!run.workspaceId) return;

  await prisma.deferredEdge.upsert({
    where: {
      workspaceId_source_fromIdentifier_type_toIdentifier: {
        workspaceId: run.workspaceId,
        source: run.source,
        fromIdentifier: from,
        type,
        toIdentifier: to,
      },
    },
    create: {
      workspaceId: run.workspaceId,
      source: run.source,
      fromIdentifier: from,
      type,
      toIdentifier: to,
      teamId: run.teamId,
      runId: run.id,
    },
    update: {},
  });
  counts.deferredEdges = (counts.deferredEdges ?? 0) + 1;
}

/**
 * Links the edges parked by earlier imports of this workspace, now that this import may have
 * brought the other end. An edge is settled when both ends exist, linked or reported; one
 * that still lacks an end stays parked for the next import.
 */
async function resolveDeferredEdges(
  run: ImportRun,
  counts: Counts,
  report: Report,
) {
  if (!run.workspaceId) return;
  const parked = await prisma.deferredEdge.findMany({
    where: { workspaceId: run.workspaceId, resolvedAt: null },
    orderBy: { createdAt: "asc" },
    take: LINKS_PER_STEP,
  });

  for (const edge of parked) {
    const [fromId, toId] = await Promise.all([
      sourceIssueId(run, edge.fromIdentifier),
      sourceIssueId(run, edge.toIdentifier),
    ]);

    if (!fromId || !toId) continue;
    try {
      if (edge.type === "parent")
        await linkParent(
          run,
          edge.teamId,
          counts,
          report,
          edge.fromIdentifier,
          fromId,
          edge.toIdentifier,
          toId,
        );
      else {
        const type = RELATION_TYPE[edge.type];

        if (!type)
          throw unsupported(
            `relation "${edge.type}" has no equivalent, skipped`,
            { kind: "unsupported-relation", from: edge.fromIdentifier, relation: edge.type, to: edge.toIdentifier },
          );
        await linkRelation(
          run,
          edge.teamId,
          counts,
          report,
          edge.fromIdentifier,
          fromId,
          edge.type,
          type,
          edge.toIdentifier,
          toId,
        );
      }
    } catch (error) {
      const fault = error as Fault;

      pushError(
        report,
        `${edge.fromIdentifier}: ${error instanceof Error ? error.message : "could not be linked"}`,
        fault.detail ?? {
          kind: "edge",
          from: edge.fromIdentifier,
          relation: edge.type,
          to: edge.toIdentifier,
        },
      );
    }
    await prisma.deferredEdge.update({
      where: { id: edge.id },
      data: { resolvedAt: new Date(), attempts: { increment: 1 } },
    });
    counts.resolvedEdges = (counts.resolvedEdges ?? 0) + 1;
  }
}

async function linksStage(
  run: ImportRun,
  counts: Counts,
  report: Report,
): Promise<Outcome> {
  const deferred = await prisma.importMapping.findMany({
    where: {
      runId: run.id,
      targetType: { in: ["deferred-parent", "deferred-relation"] },
    },
    orderBy: { createdAt: "asc" },
    take: LINKS_PER_STEP,
  });

  if (!deferred.length) {
    await resolveDeferredEdges(run, counts, report);
    return { stage: "templates", status: "running", cursor: null };
  }
  // An issue this run did not import may still be here: another run imported its team into
  // this workspace, and the crosswalk knows what it became.
  const issueIdFor = (identifier: string) => sourceIssueId(run, identifier);

  for (const row of deferred) {
    const prior = pendingExceptions.get(report)?.length ?? 0;

    try {
      if (row.targetType === "deferred-parent") {
        const child = row.sourceId.slice("parent:".length);
        const [childId, parentId] = await Promise.all([
          issueIdFor(child),
          issueIdFor(row.targetId),
        ]);

        if (childId && parentId) {
          await linkParent(
            run,
            run.teamId,
            counts,
            report,
            child,
            childId,
            row.targetId,
            parentId,
          );
        } else if (childId) {
          // The parent's team has not been imported into this workspace yet.
          await parkEdge(run, "parent", child, row.targetId, counts);
        } else {
          pushError(
            report,
            `${child}: parent ${row.targetId} is not in this import, left as a top-level issue`,
            { kind: "missing-issue", issue: child, parent: row.targetId },
          );
        }
      } else {
        const edge = jsonObject<{
          from?: string | null;
          type?: string;
          to?: string;
        }>(parseEdge(row.targetId));
        const linearType = (edge.type ?? "").toLowerCase();

        if (linearType === "similar") {
          counts.similar = (counts.similar ?? 0) + 1;
        } else {
          const type = RELATION_TYPE[linearType];

          if (!type) {
            pushError(
              report,
              `${edge.from}: relation "${edge.type}" has no equivalent, skipped`,
              {
                kind: "unsupported-relation",
                from: edge.from ?? null,
                relation: edge.type ?? null,
                to: edge.to ?? null,
              },
            );
          } else {
            const [fromId, toId] = await Promise.all([
              edge.from ? issueIdFor(edge.from) : null,
              edge.to ? issueIdFor(edge.to) : null,
            ]);

            if (fromId && toId && edge.to) {
              await linkRelation(
                run,
                run.teamId,
                counts,
                report,
                edge.from ?? "",
                fromId,
                linearType,
                type,
                edge.to,
                toId,
              );
            } else if (fromId && edge.from && edge.to) {
              // The related issue's team has not been imported into this workspace yet.
              await parkEdge(run, linearType, edge.from, edge.to, counts);
            } else {
              pushError(
                report,
                `${edge.from}: relation to ${edge.to} is not among this workspace's imports, skipped`,
                {
                  kind: "missing-issue",
                  issue: edge.from ?? null,
                  to: edge.to ?? null,
                },
              );
            }
          }
        }
      }
    } catch (error) {
      const fault = error as Fault;

      pushError(
        report,
        `${row.sourceId}: ${error instanceof Error ? error.message : "could not be linked"}`,
        fault.detail,
      );
    }
    if ((pendingExceptions.get(report)?.length ?? 0) > prior) {
      await prisma.importMapping.update({
        where: { id: row.id },
        data: {
          targetType: row.targetType.replace("deferred-", "unresolved-"),
        },
      });
    } else await prisma.importMapping.delete({ where: { id: row.id } });
  }

  // The last page of this run's edges is the moment to try the parked ones again.
  if (deferred.length < LINKS_PER_STEP)
    await resolveDeferredEdges(run, counts, report);
  return deferred.length === LINKS_PER_STEP
    ? { stage: "links", status: "running" }
    : { stage: "templates", status: "running", cursor: null };
}
