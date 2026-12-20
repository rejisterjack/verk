import { notFound } from "next/navigation";

import { SettingsHeader, SettingsPage } from "@/components/settings-page";
import { requireTeamBySlug } from "@/lib/rbac";
import { listRecentDomainEvents } from "@/lib/services/domain-events";
import { teamDiagnostics } from "@/lib/services/diagnostics";
import { workspaceRoleOf } from "@/lib/services/effective-access";
import { storageReport } from "@/lib/services/storage-lifecycle";
import { searchIndexStatus } from "@/lib/services/search-index";
import {
  setWorkspaceControls,
  WORKER_CLASSES,
} from "@/lib/services/workspace-controls";

function timestamp(value: Date) {
  return value.toISOString().slice(0, 16).replace("T", " ");
}

function host(url: string) {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** One figure in a row of cards. `tone` is a semantic text color class. */
function Stat({
  label,
  value,
  tone = "text-foreground",
}: {
  label: string;
  value: number | string;
  tone?: string;
}) {
  const isLongString = typeof value === "string" && value.length > 8;

  return (
    <div className="min-w-0 rounded-xl border border-separator bg-overlay px-3.5 py-2.5 shadow-sm">
      <dt className="text-xs text-muted">{label}</dt>
      <dd
        className={`mt-1 tabular-nums font-semibold ${
          isLongString ? "text-[14px] leading-snug" : "text-xl"
        } ${tone}`}
      >
        {value}
      </dd>
    </div>
  );
}

function SectionTitle({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <h2 className="text-sm font-semibold" id={id}>
        {title}
      </h2>
      <p className="text-xs text-muted">{children}</p>
    </div>
  );
}

export default async function SystemHealthPage({
  params,
  searchParams,
}: {
  params: Promise<{ teamSlug: string }>;
  searchParams?: Promise<{ storage?: string }>;
}) {
  const { teamSlug } = await params;
  let teamCtx;

  try {
    teamCtx = await requireTeamBySlug(teamSlug, "ADMIN");
  } catch {
    notFound();
  }

  const [diagnostics, events, searchStatus] = await Promise.all([
    teamDiagnostics(teamCtx.team.id),
    listRecentDomainEvents(teamCtx.team.id, 50),
    searchIndexStatus(teamCtx.team.id),
  ]);
  const { jobs: health, webhooks, migration, config } = diagnostics;
  const handlers = diagnostics.events.handlers;
  const controls = diagnostics.controls;
  const deployment = diagnostics.deployment[0];

  // Holds or releases one class of work, or flips the outbound-effects switch. The form
  // says which; the service needs the workspace role, which a team admin may not have.
  async function changeControls(formData: FormData) {
    "use server";
    const { team, user } = await requireTeamBySlug(teamSlug, "ADMIN");
    const role =
      (await workspaceRoleOf(team.workspaceId, user.id!)) ?? "GUEST";
    const worker = String(formData.get("worker") ?? "");
    const paused = new Set(controls.pausedWorkers);

    if (worker === "outbound") {
      await setWorkspaceControls(
        team.id,
        { outboundEffects: !controls.outboundEffects },
        { userId: user.id!, role },
      );
    } else if (worker === "hold") {
      // A week by default: long enough for a rehearsal or a rollback, short enough to be
      // remembered. The sweep skips the whole workspace while it stands.
      await setWorkspaceControls(
        team.id,
        { recoveryHoldUntil: new Date(Date.now() + 7 * 86_400_000) },
        { userId: user.id!, role },
      );
    } else if (worker === "release-hold") {
      await setWorkspaceControls(
        team.id,
        { recoveryHoldUntil: null },
        { userId: user.id!, role },
      );
    } else if ((WORKER_CLASSES as readonly string[]).includes(worker)) {
      if (paused.has(worker)) paused.delete(worker);
      else paused.add(worker);
      await setWorkspaceControls(
        team.id,
        { pausedWorkers: [...paused] },
        { userId: user.id!, role },
      );
    }
  }

  async function reindexSearch() {
    "use server";
    const { team } = await requireTeamBySlug(teamSlug, "ADMIN");
    const { enqueueJob } = await import("@/lib/services/jobs");

    await enqueueJob({
      kind: "search.reindex_team",
      teamId: team.id,
      payload: { teamId: team.id },
      dedupeKey: `search-reindex:${team.id}`,
    });
  }

  // Object storage against the database is one listing: read only when it is asked for.
  const storage =
    (await searchParams)?.storage === "1" && teamCtx.team.workspaceId
      ? await storageReport()
      : null;

  return (
    <SettingsPage width="lg">
      <SettingsHeader
        description="Queue, event, webhook, database and configuration health for this team. Admins only."
        title="System health"
      />

      <section aria-labelledby="queue-heading">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold" id="queue-heading">
              Background jobs
            </h2>
            <p className="text-xs text-muted">
              Retryable work is leased from Postgres and recovered if a worker
              stops unexpectedly. Workspace-wide: {health.workspace.queued}{" "}
              queued · {health.workspace.running} running ·{" "}
              {health.workspace.failed} failed.
            </p>
          </div>
          {health.oldestQueuedAt ? (
            <p className="text-xs text-muted">
              Oldest due: {timestamp(health.oldestQueuedAt)} UTC
            </p>
          ) : null}
        </div>

        <dl className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
          <Stat label="Queued" value={health.queued} />
          <Stat label="Running" tone="text-accent" value={health.running} />
          <Stat
            label="Failed"
            tone={health.failed > 0 ? "text-danger" : "text-foreground"}
            value={health.failed}
          />
        </dl>

        {health.recentFailures.length > 0 ? (
          <div className="mt-4">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">
              Recent failures
            </h3>
            <ul className="mt-2 divide-y divide-separator rounded-lg border border-separator text-xs">
              {health.recentFailures.map((failure) => (
                <li key={failure.id} className="px-3 py-2">
                  <div className="flex flex-wrap justify-between gap-2">
                    <span className="font-mono text-danger">
                      {failure.kind}
                    </span>
                    <time
                      className="text-muted"
                      dateTime={failure.updatedAt.toISOString()}
                    >
                      {timestamp(failure.updatedAt)} UTC
                    </time>
                  </div>
                  <p className="mt-1 text-muted">
                    {failure.attempts} attempts ·{" "}
                    {failure.lastError ?? "Unknown error"}
                  </p>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <p className="mt-3 rounded-lg border border-success/30 bg-success-soft px-3 py-2 text-xs text-success-soft-foreground">
            No failed jobs.
          </p>
        )}
      </section>

      <section aria-labelledby="search-heading" className="mt-8">
        <SectionTitle id="search-heading" title="Search index">
          One row per searchable issue, comment, project, initiative, document,
          customer, cycle, release and person. Mutations update it as they
          happen; failed writes are repaired by a background job.
        </SectionTitle>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <dl className="grid flex-1 grid-cols-2 gap-2 sm:grid-cols-4">
            <Stat label="Documents" value={searchStatus.total} />
            <Stat label="Issues" value={searchStatus.byKind.issue ?? 0} />
            <Stat
              label="Pending jobs"
              tone={
                searchStatus.pendingJobs > 0
                  ? "text-warning"
                  : "text-foreground"
              }
              value={searchStatus.pendingJobs}
            />
            <Stat
              label="Oldest row"
              value={
                searchStatus.oldestIndexedAt
                  ? timestamp(searchStatus.oldestIndexedAt)
                  : "empty"
              }
            />
          </dl>
          <form action={reindexSearch}>
            <button
              className="rounded-md border border-separator bg-surface px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-default"
              type="submit"
            >
              Rebuild index
            </button>
          </form>
        </div>
      </section>

      <section aria-labelledby="webhooks-heading" className="mt-8">
        <SectionTitle id="webhooks-heading" title="Webhook deliveries">
          Outgoing deliveries for this team. A pending delivery is waiting for
          its next retry; a failed one gave up or was refused.
        </SectionTitle>

        <dl className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Stat
            label="Endpoints"
            value={`${webhooks.enabled} / ${webhooks.configured}`}
          />
          <Stat
            label="Pending"
            tone={webhooks.pending > 0 ? "text-warning" : "text-foreground"}
            value={webhooks.pending}
          />
          <Stat
            label="Failed"
            tone={webhooks.failed > 0 ? "text-danger" : "text-foreground"}
            value={webhooks.failed}
          />
          <Stat label="Delivered 24h" value={webhooks.delivered24h} />
        </dl>

        {webhooks.attention.length > 0 ? (
          <ul className="mt-4 divide-y divide-separator rounded-lg border border-separator text-xs">
            {webhooks.attention.map((delivery) => (
              <li
                key={delivery.id}
                className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-3 py-2"
              >
                <span className="font-mono text-accent">{delivery.event}</span>
                <span className="text-foreground">
                  {host(delivery.webhook.url)}
                </span>
                <span
                  className={
                    delivery.status === "failed"
                      ? "font-medium text-danger"
                      : "font-medium text-warning"
                  }
                >
                  {delivery.status}
                </span>
                <span className="text-muted">
                  {delivery.attempts} attempts
                  {delivery.lastCode ? ` · HTTP ${delivery.lastCode}` : ""}
                  {delivery.lastError ? ` · ${delivery.lastError}` : ""}
                </span>
                <time
                  className="text-muted sm:ml-auto"
                  dateTime={delivery.createdAt.toISOString()}
                >
                  {timestamp(delivery.createdAt)} UTC
                </time>
              </li>
            ))}
          </ul>
        ) : webhooks.configured === 0 ? (
          <p className="mt-3 text-sm text-muted">No webhooks configured.</p>
        ) : (
          <p className="mt-4 rounded-lg border border-success/30 bg-success-soft px-3 py-2 text-xs text-success-soft-foreground">
            Nothing waiting and nothing failed.
          </p>
        )}
      </section>

      <section aria-labelledby="handlers-heading" className="mt-8">
        <SectionTitle id="handlers-heading" title="Event processing">
          Every stored event is handed to its handlers in order and each one is
          isolated. Outcomes are remembered by this server instance; set{" "}
          <code className="font-mono text-foreground">LOG_LEVEL=debug</code> to
          trace every handler in the logs.
        </SectionTitle>

        <dl className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Stat label="Events 24h" value={diagnostics.events.last24h} />
          <Stat
            label="Event types 24h"
            value={diagnostics.events.byType.length}
          />
          <Stat
            label="Handlers failed"
            tone={handlers.failed > 0 ? "text-danger" : "text-foreground"}
            value={handlers.failed}
          />
          <Stat label="Runs remembered" value={handlers.remembered} />
        </dl>

        {handlers.recent.length > 0 ? (
          <ul className="mt-4 divide-y divide-separator rounded-lg border border-separator text-xs">
            {handlers.recent.map((run) => (
              <li
                key={`${run.eventId}:${run.handler}`}
                className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-3 py-2"
              >
                <span className="font-medium text-foreground">
                  {run.handler}
                </span>
                <span className="font-mono text-accent">{run.type}</span>
                <span className={run.ok ? "text-success" : "text-danger"}>
                  {run.ok ? "ok" : "failed"}
                </span>
                <span className="text-muted">
                  {run.durationMs} ms{run.error ? ` · ${run.error}` : ""}
                </span>
                <time className="text-muted sm:ml-auto" dateTime={run.at}>
                  {timestamp(new Date(run.at))} UTC
                </time>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 text-sm text-muted">
            No handler runs remembered yet on this server instance.
          </p>
        )}
      </section>

      <section aria-labelledby="database-heading" className="mt-8">
        <SectionTitle id="database-heading" title="Database &amp; migrations">
          A round trip to Postgres and the newest migration applied to it.
        </SectionTitle>

        <dl className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
          <Stat
            label="Database"
            tone={diagnostics.database.ok ? "text-success" : "text-danger"}
            value={diagnostics.database.ok ? "Reachable" : "Unreachable"}
          />
          <Stat
            label="Latency"
            value={`${diagnostics.database.latencyMs} ms`}
          />
          <Stat
            label="Last migration"
            tone="text-accent"
            value={migration ? migration.name : "None (db push)"}
          />
        </dl>
        {migration ? (
          <p className="mt-2 text-xs text-muted">
            Applied {timestamp(migration.finishedAt)} UTC
          </p>
        ) : null}
        {diagnostics.database.ok ? null : (
          <p className="mt-2 text-xs text-danger">
            {diagnostics.database.error}
          </p>
        )}
      </section>

      <section aria-labelledby="controls-heading" className="mt-8">
        <SectionTitle id="controls-heading" title="Controls">
          Hold a class of work for this workspace, or stop everything that leaves
          it. Held work waits; nothing is dropped. Workspace admins only.
        </SectionTitle>

        <ul className="mt-3 grid gap-1.5 sm:grid-cols-2">
          {WORKER_CLASSES.map((worker) => {
            const held = controls.pausedWorkers.includes(worker);
            const leaving =
              worker === "integrations" || worker === "notifications";

            return (
              <li
                key={worker}
                className="flex items-center justify-between gap-3 rounded-lg border border-separator bg-surface px-3 py-2 text-xs"
              >
                <span className="font-medium text-foreground">{worker}</span>
                <span className="flex items-center gap-2">
                  <span
                    className={
                      held || (leaving && !controls.outboundEffects)
                        ? "text-warning"
                        : "text-success"
                    }
                  >
                    {held
                      ? "Paused"
                      : leaving && !controls.outboundEffects
                        ? "Held: outbound effects are off"
                        : "Running"}
                  </span>
                  <form action={changeControls}>
                    <input name="worker" type="hidden" value={worker} />
                    <button
                      className="rounded-md border border-separator bg-overlay px-2 py-0.5 text-xs text-foreground hover:bg-default"
                      type="submit"
                    >
                      {held ? "Release" : "Pause"}
                    </button>
                  </form>
                </span>
              </li>
            );
          })}
        </ul>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-separator bg-surface px-3 py-2 text-xs">
          <span>
            <span className="font-medium text-foreground">Outbound effects</span>
            <span className="text-muted">
              {" "}
              — webhooks, chat, mail and provider writes. Currently{" "}
              {controls.outboundEffects ? "on" : "off"}.
            </span>
          </span>
          <form action={changeControls}>
            <input name="worker" type="hidden" value="outbound" />
            <button
              className="rounded-md border border-separator bg-overlay px-2 py-0.5 text-xs text-foreground hover:bg-default"
              type="submit"
            >
              {controls.outboundEffects ? "Stop" : "Resume"}
            </button>
          </form>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-separator bg-surface px-3 py-2 text-xs">
          <span>
            <span className="font-medium text-foreground">Recovery hold</span>
            <span className="text-muted">
              {" "}
              — no retention sweep touches this workspace while it
              stands.{" "}
              {controls.recoveryHoldUntil
                ? `Held until ${controls.recoveryHoldUntil.slice(0, 10)}.`
                : "Not on hold."}
            </span>
          </span>
          <form action={changeControls}>
            <input
              name="worker"
              type="hidden"
              value={controls.recoveryHoldUntil ? "release-hold" : "hold"}
            />
            <button
              className="rounded-md border border-separator bg-overlay px-2 py-0.5 text-xs text-foreground hover:bg-default"
              type="submit"
            >
              {controls.recoveryHoldUntil
                ? "Release the hold"
                : "Hold for 7 days"}
            </button>
          </form>
        </div>

        <p className="mt-3 text-xs text-muted">
          Last backup:{" "}
          {diagnostics.backup.lastBackupAt
            ? `${diagnostics.backup.lastBackupAt.slice(0, 16).replace("T", " ")} (${diagnostics.backup.ageDays} day(s) old)`
            : "none recorded"}
          {" · "}
          <a
            className="text-accent hover:underline"
            href={`?storage=${storage ? "0" : "1"}#controls-heading`}
              >
            {storage
              ? "Hide the object storage comparison"
              : "Compare object storage with the database"}
          </a>
        </p>

        {storage ? (
          <div className="mt-3 rounded-lg border border-separator bg-surface px-3 py-2 text-xs">
            <p className="font-medium text-foreground">
              {storage.configured
                ? `${storage.stored} object(s) in storage, ${storage.referenced} the database points at.`
                : "Object storage is not configured on this deployment."}
            </p>
            {storage.configured ? (
              <>
                <p className="mt-1 text-muted">
                  {storage.unreferenced.count} object(s) no attachment, document
                  asset or project file points at — a list to judge, not to delete.
                  {storage.unreferenced.sample.length > 0 && (
                    <>
                      {" "}
                      For example: {storage.unreferenced.sample.slice(0, 5).join(", ")}
                      {storage.unreferenced.count > 5 ? ", …" : ""}
                    </>
                  )}
                </p>
                <p
                  className={`mt-1 ${
                    storage.missing.count ? "text-warning" : "text-muted"
                  }`}
                >
                  {storage.missing.count} row(s) point at an object that is gone.
                  {storage.missing.sample.length > 0 && (
                    <> For example: {storage.missing.sample.slice(0, 5).join(", ")}</>
                  )}
                </p>
              </>
            ) : null}
          </div>
        ) : null}

        {deployment ? (
          <p className="mt-3 text-xs text-muted">
            Serving {deployment.environment} · {deployment.version}
            {deployment.commit ? ` · ${deployment.commit.slice(0, 12)}` : ""} ·
            migration {deployment.migration ?? "none"}
          </p>
        ) : null}
      </section>

      <section aria-labelledby="config-heading" className="mt-8">
        <SectionTitle id="config-heading" title="Configuration">
          Which capabilities this deployment has credentials for. Values are
          never shown.
        </SectionTitle>

        {config.missingRequired.length > 0 ? (
          <p className="mt-3 rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-xs text-danger-soft-foreground">
            Missing required environment: {config.missingRequired.join(", ")}
          </p>
        ) : (
          <p className="mt-3 rounded-lg border border-success/30 bg-success-soft px-3 py-2 text-xs text-success-soft-foreground">
            All required environment variables are set.
          </p>
        )}

        <ul className="mt-3 flex flex-wrap gap-1.5">
          {config.integrations.map((integration) => (
            <li
              key={integration.key}
              className={
                integration.configured
                  ? "rounded-full border border-success/30 bg-success-soft px-2.5 py-0.5 text-xs text-success-soft-foreground"
                  : "rounded-full border border-separator bg-surface px-2.5 py-0.5 text-xs text-muted"
              }
            >
              {integration.label}
              <span className="sr-only">
                {integration.configured ? " configured" : " not configured"}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="events-heading" className="mt-8">
        <h2 className="text-sm font-semibold" id="events-heading">
          Recent domain events
        </h2>
        <p className="text-xs text-muted">
          Versioned facts committed with product changes and retained for 90
          days.
        </p>
        {diagnostics.events.byType.length > 0 ? (
          <p className="mt-2 text-xs text-muted">
            Last 24 hours:{" "}
            {diagnostics.events.byType
              .map((row) => `${row.type} ${row.count}`)
              .join(" · ")}
          </p>
        ) : null}
        {events.length > 0 ? (
          <ul className="mt-3 divide-y divide-separator rounded-lg border border-separator text-xs">
            {events.map((event) => (
              <li
                key={event.id}
                className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2"
              >
                <span className="font-mono text-accent">{event.type}</span>
                <span className="min-w-0 break-all text-muted">
                  {event.resourceType}
                  {event.resourceId ? ` · ${event.resourceId}` : ""}
                </span>
                <time
                  className="text-muted sm:ml-auto"
                  dateTime={event.createdAt.toISOString()}
                >
                  {timestamp(event.createdAt)} UTC · v{event.schemaVersion}
                </time>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 text-sm text-muted">
            Events will appear after an issue or comment is created or updated.
          </p>
        )}
      </section>
    </SettingsPage>
  );
}
