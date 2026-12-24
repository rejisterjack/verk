import { wakeInbox } from "./notifications";
import { processTriage } from "./triage-queue";
import {sendPlanningReminders} from "./planning-subscriptions";
import { scheduleReleases } from "./releases";
import { pruneDomainEvents } from "@/lib/services/domain-events";
import { enqueueJob, pruneJobs } from "@/lib/services/jobs";
import { pruneAuditLog } from "@/lib/services/audit";
import { pruneOAuthClients, pruneOAuthCodes } from "@/lib/services/oauth";
import { pruneTrackedSessions } from "@/lib/services/sessions";
import { reindexEmptyTeams } from "@/lib/services/search-index";
import { pruneDeliveries, retryDueDeliveries } from "@/lib/services/webhooks";
import { snapshotActiveCycles } from "@/lib/services/cycle-analytics";
import { applyCycleAssignmentRulesForAll } from "@/lib/services/cycle-assignment";
import { backfillCycleScope } from "@/lib/services/cycle-history";
import { advanceDueCycles } from "@/lib/services/cycles";
import { purgeDeletedIssues } from "@/lib/services/issues";
import { applyIssueLifecycleRules } from "@/lib/services/issue-lifecycle";
import { retentionSweep } from "@/lib/services/retention";
import { backupStatus } from "@/lib/services/backup-integrity";
import { logger } from "@/lib/logger";

export async function runDailyMaintenance() {
  await wakeInbox();
  const triage = await processTriage();
  const planningReminders=await sendPlanningReminders();
  const releasesCreated = await scheduleReleases();
  const advanced = await advanceDueCycles();
  // The team rules go first: an issue they archive is kept, and only a deleted one is ever
  // purged below. (G01: an archive is never a deletion.)
  const lifecycle = await applyIssueLifecycleRules();
  const purged = await purgeDeletedIssues();
  const snapshots = await snapshotActiveCycles();
  // Cycles that predate the scope history get it seeded once; the assignment rules catch
  // what was created since a cycle became current.
  const cycleScope = await backfillCycleScope();
  const cycleRules = await applyCycleAssignmentRulesForAll();
  const auditPruned = await pruneAuditLog();
  const oauthCodesPruned = await pruneOAuthCodes();
  const oauthClientsPruned = await pruneOAuthClients();
  const sessionsPruned = await pruneTrackedSessions();
  const searchReindexed = await reindexEmptyTeams();
  const snapshotDay = new Date().toISOString().slice(0, 10);

  await enqueueJob({
    kind: "analytics.snapshot_teams",
    dedupeKey: `analytics:snapshot:${snapshotDay}`,
  });

  // The safety net for the hourly tick: the schedule handler books its own next hour, and
  // this puts one back if that chain ever broke.
  await enqueueJob({ kind: "automation.schedule", dedupeKey: "automation:schedule:daily" });
  // Knowledge upkeep rides the daily sweep. Dedupe keys keep one run per day
  // even when the maintenance job itself retries.
  await enqueueJob({
    kind: "knowledge.review_reminders",
    dedupeKey: `knowledge:reminders:${snapshotDay}`,
  });
  await enqueueJob({
    kind: "knowledge.stale_detect",
    dedupeKey: `knowledge:stale:${snapshotDay}`,
  });
  await enqueueJob({
    kind: "knowledge.compact_revisions",
    dedupeKey: `knowledge:compact:${snapshotDay}`,
  });
  const webhooksRetried = await retryDueDeliveries();
  const deliveriesPruned = await pruneDeliveries();
  const eventsPruned = await pruneDomainEvents();
  const jobsPruned = await pruneJobs();
  // What is past its days goes last, after every other sweep has decided what it still needs.
  const retention = await retentionSweep();
  const backup = await backupStatus();

  if (backup.stale)
    logger.warn("backup.stale", { lastBackupAt: backup.lastBackupAt });

  return {
    advanced,
    releasesCreated,planningReminders,triage,
    autoClosed: lifecycle.autoClosed,
    autoArchived: lifecycle.autoArchived,
    purged,
    snapshots,
    cycleScope,
    cycleRules,
    auditPruned,
    oauthCodesPruned,
    oauthClientsPruned,
    sessionsPruned,
    searchReindexed,
    analyticsQueued: true,
    knowledgeQueued: true,
    webhooksRetried,
    deliveriesPruned,
    eventsPruned,
    jobsPruned,
    retention,
    backup,
  };
}
