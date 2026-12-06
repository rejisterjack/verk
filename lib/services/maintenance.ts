import { pruneDomainEvents } from "@/lib/services/domain-events";
import { enqueueJob, pruneJobs } from "@/lib/services/jobs";
import { pruneAuditLog } from "@/lib/services/audit";
import { pruneOAuthCodes } from "@/lib/services/oauth";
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
  const sessionsPruned = await pruneTrackedSessions();
  const searchReindexed = await reindexEmptyTeams();
  const snapshotDay = new Date().toISOString().slice(0, 10);

  await enqueueJob({
    kind: "analytics.snapshot_teams",
    dedupeKey: `analytics:snapshot:${snapshotDay}`,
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
    sessionsPruned,
    searchReindexed,
    analyticsQueued: true,
    webhooksRetried,
    deliveriesPruned,
    eventsPruned,
    jobsPruned,
  };
}
