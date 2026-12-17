import { pruneDomainEvents } from "@/lib/services/domain-events";
import { enqueueJob, pruneJobs } from "@/lib/services/jobs";
import { pruneAuditLog } from "@/lib/services/audit";
import { pruneOAuthClients, pruneOAuthCodes } from "@/lib/services/oauth";
import { pruneTrackedSessions } from "@/lib/services/sessions";
import { reindexEmptyTeams } from "@/lib/services/search-index";
import { pruneDeliveries, retryDueDeliveries } from "@/lib/services/webhooks";
import { snapshotActiveCycles } from "@/lib/services/cycle-analytics";
import { advanceDueCycles } from "@/lib/services/cycles";
import { purgeArchivedIssues } from "@/lib/services/issues";

export async function runDailyMaintenance() {
  const advanced = await advanceDueCycles();
  const purged = await purgeArchivedIssues();
  const snapshots = await snapshotActiveCycles();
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

  return {
    advanced,
    purged,
    snapshots,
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
  };
}
