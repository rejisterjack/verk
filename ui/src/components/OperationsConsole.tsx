import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiFetch, type Team } from "../lib/api";
import { locale as regionalLocale } from "../lib/localization";
import { Badge, Button, LoadError } from "./UI";

interface AuditEntry {
  id: string;
  action: string;
  resourceType?: string | null;
  resourceId?: string | null;
  actorId?: string | null;
  summary?: string | null;
  createdAt: string;
}

interface BackgroundJob {
  id: string;
  kind: string;
  status: string;
  attempts: number;
  maxAttempts: number;
  lastError?: string | null;
  runAt: string;
}

interface ProviderInfo {
  id: string;
  name?: string;
  enabled?: boolean;
  configured?: boolean;
}

const field =
  "min-w-0 rounded-md border border-separator bg-field-background px-2.5 py-1.5 text-[12px] text-foreground placeholder:text-muted focus:border-accent focus:outline-none";

export function OperationsConsole({ team }: { team: Team }) {
  const [auditQuery, setAuditQuery] = useState("");
  const [resourceFilter, setResourceFilter] = useState("");
  const [jobStatusFilter, setJobStatusFilter] = useState("");

  const audit = useQuery({
    queryKey: ["ops-audit", team.id],
    queryFn: () =>
      apiFetch<{ entries?: AuditEntry[]; logs?: AuditEntry[]; audit?: AuditEntry[] }>(
        `/api/teams/${encodeURIComponent(team.id)}/audit`,
      ),
  });

  const jobs = useQuery({
    queryKey: ["ops-jobs", team.id],
    queryFn: () =>
      apiFetch<{ jobs: BackgroundJob[] }>(
        `/api/teams/${encodeURIComponent(team.id)}/jobs`,
      ),
  });

  const diagnostics = useQuery({
    queryKey: ["ops-diagnostics", team.id],
    queryFn: () =>
      apiFetch<Record<string, unknown>>(
        `/api/teams/${encodeURIComponent(team.id)}/diagnostics`,
      ),
  });

  const providers = useQuery({
    queryKey: ["ops-providers"],
    queryFn: () =>
      apiFetch<{ providers?: ProviderInfo[]; saml?: boolean; github?: boolean; google?: boolean; oidc?: boolean }>(
        `/api/auth/providers`,
      ),
  });

  const allAudit: AuditEntry[] =
    audit.data?.entries ?? audit.data?.logs ?? audit.data?.audit ?? [];
  const resourceTypes = Array.from(
    new Set(allAudit.map((e) => e.resourceType).filter((v): v is string => Boolean(v))),
  ).sort();

  const filteredAudit = allAudit.filter((entry) => {
    if (resourceFilter && entry.resourceType !== resourceFilter) return false;
    if (!auditQuery.trim()) return true;
    const q = auditQuery.trim().toLowerCase();
    return [entry.action, entry.resourceType, entry.resourceId, entry.actorId, entry.summary]
      .filter(Boolean)
      .some((v) => String(v).toLowerCase().includes(q));
  });

  const allJobs = jobs.data?.jobs ?? [];
  const filteredJobs = allJobs.filter((j) =>
    jobStatusFilter ? j.status.toLowerCase() === jobStatusFilter.toLowerCase() : true,
  );
  const failedJobs = allJobs.filter((j) => j.status.toLowerCase() === "failed").length;

  return (
    <div className="space-y-4">
      {/* Organization Identity Providers & SAML Metadata */}
      <section className="space-y-3 rounded-lg border border-separator bg-background p-4 text-[12px]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-[14px] font-semibold text-foreground">
              Organization sign-in & identity providers
            </h2>
            <p className="text-muted">
              Federated SAML 2.0, OIDC, GitHub, and Google sign-in status alongside local recovery.
            </p>
          </div>
          <a
            href="/api/auth/saml/metadata"
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-7 items-center rounded-md border border-separator bg-surface px-2.5 text-[11px] font-medium text-foreground hover:bg-default"
          >
            SAML SP Metadata XML
          </a>
        </div>
        {providers.isError && <LoadError query={providers} />}
        {providers.data && (
          <div className="flex flex-wrap gap-2">
            {(providers.data.providers ?? []).length > 0
              ? providers.data.providers!.map((p) => (
                  <Badge
                    key={p.id}
                    tone={p.enabled || p.configured ? "success" : "neutral"}
                  >
                    {p.name ?? p.id}: {p.enabled || p.configured ? "Configured" : "Not configured"}
                  </Badge>
                ))
              : (["saml", "github", "google", "oidc"] as const).map((k) => {
                  const active = Boolean(providers.data?.[k]);
                  return (
                    <Badge key={k} tone={active ? "success" : "neutral"}>
                      {k.toUpperCase()}: {active ? "Configured" : "Not configured"}
                    </Badge>
                  );
                })}
          </div>
        )}
      </section>

      {/* Queue Health & Redacted Diagnostics */}
      <section className="space-y-3 rounded-lg border border-separator bg-background p-4 text-[12px]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-[14px] font-semibold text-foreground">
              Background jobs & redacted diagnostics
            </h2>
            <p className="text-muted">
              Queue status, retry telemetry, and zero-secret diagnostics bundle export.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={failedJobs > 0 ? "danger" : "success"} mono>
              {failedJobs > 0 ? `${failedJobs} failed` : `${allJobs.length} queued/recorded`}
            </Badge>
            <Button
              size="xs"
              variant="secondary"
              disabled={jobs.isFetching}
              onClick={() => {
                void jobs.refetch();
                void diagnostics.refetch();
              }}
            >
              Refresh
            </Button>
            <a
              href={`/api/teams/${encodeURIComponent(team.id)}/diagnostics/bundle`}
              download="verk-diagnostics.zip"
              className="inline-flex h-7 items-center rounded-md border border-separator bg-surface px-2.5 text-[11px] font-medium text-foreground hover:bg-default"
            >
              Download redacted bundle
            </a>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter jobs by status"
            className={field}
            value={jobStatusFilter}
            onChange={(e) => setJobStatusFilter(e.target.value)}
          >
            <option value="">All job states</option>
            <option value="pending">Pending</option>
            <option value="running">Running</option>
            <option value="completed">Completed</option>
            <option value="failed">Failed</option>
          </select>
        </div>

        {jobs.isError && <LoadError query={jobs} />}
        {filteredJobs.length === 0 ? (
          <p className="text-muted">No background jobs match the selected state.</p>
        ) : (
          <div className="verk-scroll-thin max-h-56 space-y-1.5 overflow-auto">
            {filteredJobs.slice(0, 50).map((job) => (
              <div
                key={job.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-separator bg-surface px-3 py-2"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-medium text-foreground">{job.kind}</span>
                    <Badge
                      mono
                      tone={
                        job.status === "failed"
                          ? "danger"
                          : job.status === "completed"
                            ? "success"
                            : "neutral"
                      }
                    >
                      {job.status}
                    </Badge>
                    <span className="font-mono text-[11px] text-muted">
                      attempt {job.attempts}/{job.maxAttempts}
                    </span>
                  </div>
                  {job.lastError && (
                    <p className="mt-0.5 truncate text-[11px] text-danger">{job.lastError}</p>
                  )}
                </div>
                <span className="font-mono text-[11px] text-muted">
                  {new Date(job.runAt).toLocaleString(regionalLocale)}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Filterable Audit Log Explorer */}
      <section className="space-y-3 rounded-lg border border-separator bg-background p-4 text-[12px]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-[14px] font-semibold text-foreground">Audit log explorer</h2>
            <p className="text-muted">
              Filter committed team and workspace mutations by action, resource, or actor.
            </p>
          </div>
          <a
            href={`/api/teams/${encodeURIComponent(team.id)}/audit/export`}
            download="verk-audit.csv"
            className="inline-flex h-7 items-center rounded-md border border-separator bg-surface px-2.5 text-[11px] font-medium text-foreground hover:bg-default"
          >
            Export CSV
          </a>
        </div>

        <div className="flex flex-wrap gap-2">
          <input
            aria-label="Search audit logs"
            className={`${field} min-w-48 flex-1`}
            placeholder="Filter by action, actor, or summary…"
            value={auditQuery}
            onChange={(e) => setAuditQuery(e.target.value)}
          />
          <select
            aria-label="Filter by resource type"
            className={field}
            value={resourceFilter}
            onChange={(e) => setResourceFilter(e.target.value)}
          >
            <option value="">All resources</option>
            {resourceTypes.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
          <Button
            size="xs"
            variant="ghost"
            disabled={audit.isFetching}
            onClick={() => void audit.refetch()}
          >
            Refresh
          </Button>
        </div>

        {audit.isError && <LoadError query={audit} />}
        {filteredAudit.length === 0 ? (
          <p className="text-muted">No matching audit records.</p>
        ) : (
          <div className="verk-scroll-thin max-h-64 space-y-1.5 overflow-auto">
            {filteredAudit.slice(0, 100).map((entry) => (
              <div
                key={entry.id}
                className="flex flex-wrap items-start justify-between gap-2 rounded-md border border-separator bg-surface px-3 py-2"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-medium text-foreground">{entry.action}</span>
                    {entry.resourceType && (
                      <Badge mono tone="neutral">
                        {entry.resourceType}
                      </Badge>
                    )}
                  </div>
                  {entry.summary && <p className="mt-0.5 text-muted">{entry.summary}</p>}
                </div>
                <span className="shrink-0 font-mono text-[11px] text-muted">
                  {new Date(entry.createdAt).toLocaleString(regionalLocale)}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}