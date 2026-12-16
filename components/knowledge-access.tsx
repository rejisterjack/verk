"use client";

import { useCallback, useEffect, useState } from "react";

type Subject = {
  subjectType: "USER" | "TEAM" | "SERVICE_ACCOUNT";
  id: string;
  label: string;
  detail?: string;
};

type Grant = {
  id: string;
  subjectType: "USER" | "TEAM" | "SERVICE_ACCOUNT";
  subjectId: string;
  subjectLabel?: string;
  capability: "VIEW" | "COMMENT" | "EDIT" | "MANAGE";
  expiresAt: string | null;
  createdAt: string;
};

type Source = {
  capability: string;
  via: string;
  live: boolean;
  guestScoped: boolean;
  grantId?: string;
  subjectType?: string;
  subjectId?: string;
  subjectLabel?: string | null;
  expiresAt?: string | null;
};

const CAPABILITIES = ["VIEW", "COMMENT", "EDIT", "MANAGE"] as const;

const VIA_LABEL: Record<string, string> = {
  workspaceAdmin: "Workspace admin (break-glass)",
  spaceVisibility: "Space visibility",
  spaceGrant: "Space grant",
  documentGrant: "Direct page grant",
  scope: "Service-account scope",
  none: "No access",
};

/**
 * Access management for a space or page: the effective-access explanation ("why do I
 * have access, which grant supplied it"), grant listing, and grant creation with a
 * searchable subject picker (users, teams, service accounts). All writes hit the JSON
 * APIs, which enforce MANAGE and audit every change.
 */
export function KnowledgeAccessPanel({
  workspaceId,
  targetKind,
  targetId,
  canManage,
  inheritAccess,
}: {
  workspaceId: string;
  targetKind: "space" | "page";
  targetId: string;
  canManage: boolean;
  inheritAccess?: boolean;
}) {
  const base = `/api/workspaces/${workspaceId}/knowledge/${
    targetKind === "space" ? "spaces" : "pages"
  }/${targetId}`;
  const [sources, setSources] = useState<Source[]>([]);
  const [grants, setGrants] = useState<Grant[]>([]);
  const [inherit, setInherit] = useState(inheritAccess ?? true);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Subject[]>([]);
  const [picked, setPicked] = useState<Subject | null>(null);
  const [capability, setCapability] =
    useState<(typeof CAPABILITIES)[number]>("VIEW");
  const [expiryDays, setExpiryDays] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => {
    const [accessRes, grantsRes] = await Promise.all([
      fetch(`${base}/access`),
      canManage ? fetch(`${base}/grants`) : Promise.resolve(null),
    ]);
    const access = (await accessRes.json().catch(() => ({}))) as {
      sources?: Source[];
    };

    setSources(access.sources ?? []);
    if (grantsRes?.ok) {
      const json = (await grantsRes.json()) as { grants?: Grant[] };

      setGrants(json.grants ?? []);
    }
  }, [base, canManage]);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    if (query.trim().length < 2) {
      setResults([]);

      return;
    }
    const timer = setTimeout(async () => {
      const res = await fetch(
        `/api/workspaces/${workspaceId}/knowledge/subjects?q=${encodeURIComponent(query)}`,
      );
      const json = (await res.json().catch(() => ({}))) as {
        users?: Subject[];
        teams?: Subject[];
        serviceAccounts?: Subject[];
      };

      setResults([
        ...(json.users ?? []),
        ...(json.teams ?? []),
        ...(json.serviceAccounts ?? []),
      ]);
    }, 250);

    return () => clearTimeout(timer);
  }, [query, workspaceId]);

  async function addGrant() {
    if (!picked) return;
    setBusy(true);
    setMessage("");
    try {
      const res = await fetch(`${base}/grants`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          subjectType: picked.subjectType,
          subjectId: picked.id,
          capability,
          expiresAt: expiryDays
            ? new Date(
                Date.now() + Number(expiryDays) * 86_400_000,
              ).toISOString()
            : null,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
      };

      if (!res.ok) throw new Error(json.error ?? "Could not add grant");
      setPicked(null);
      setQuery("");
      setExpiryDays("");
      await reload();
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Could not add grant",
      );
    } finally {
      setBusy(false);
    }
  }

  async function removeGrant(grantId: string) {
    setBusy(true);
    try {
      await fetch(`${base}/grants`, {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ grantId }),
      });
      await reload();
    } finally {
      setBusy(false);
    }
  }

  async function toggleInherit(next: boolean) {
    setInherit(next);
    await fetch(`${base}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ inheritAccess: next }),
    });
    await reload();
  }

  return (
    <section className="space-y-3 rounded-xl border border-separator bg-overlay p-4 shadow-sm">
      <h2 className="text-[12px] font-semibold uppercase tracking-wider text-muted">
        Access
      </h2>

      <div className="space-y-1.5 text-[12px]">
        {sources.filter((s) => s.live).length === 0 ? (
          <p className="text-muted">No access sources apply.</p>
        ) : (
          sources
            .filter((s) => s.live)
            .map((source, index) => (
              <p key={index} className="text-foreground">
                <span className="font-medium">{source.capability}</span>
                {" · "}
                {VIA_LABEL[source.via] ?? source.via}
                {source.subjectLabel ? ` (${source.subjectLabel})` : ""}
                {source.expiresAt
                  ? ` · expires ${source.expiresAt.slice(0, 10)}`
                  : ""}
                {source.guestScoped
                  ? " · guest scope (project-linked pages only)"
                  : ""}
              </p>
            ))
        )}
        {sources
          .filter((s) => !s.live)
          .map((source, index) => (
            <p key={`x${index}`} className="text-warning">
              Expired grant: {source.capability} via{" "}
              {VIA_LABEL[source.via] ?? source.via}
            </p>
          ))}
      </div>

      {targetKind === "page" && canManage ? (
        <label className="flex items-center gap-2 text-[12px] text-foreground">
          <input
            checked={inherit}
            className="accent-accent"
            type="checkbox"
            onChange={(event) => void toggleInherit(event.target.checked)}
          />
          Inherit access from space
        </label>
      ) : null}

      {canManage ? (
        <>
          <div className="space-y-1.5">
            {grants.length === 0 ? (
              <p className="text-[12px] text-muted">No direct grants yet.</p>
            ) : (
              <ul className="divide-y divide-separator rounded-lg border border-separator bg-background text-[12px]">
                {grants.map((grant) => (
                  <li
                    key={grant.id}
                    className="flex items-center justify-between gap-2 px-3 py-1.5"
                  >
                    <span className="truncate text-foreground">
                      <span className="font-medium">{grant.capability}</span>
                      {" · "}
                      {grant.subjectLabel ?? grant.subjectId}
                      {grant.expiresAt
                        ? ` · expires ${grant.expiresAt.slice(0, 10)}`
                        : ""}
                    </span>
                    <button
                      className="shrink-0 font-medium text-danger hover:underline"
                      type="button"
                      onClick={() => void removeGrant(grant.id)}
                    >
                      Revoke
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="space-y-2 rounded-lg border border-separator bg-surface/50 p-3">
            <input
              aria-label="Search people and teams"
              className="h-8 w-full rounded-md border border-separator bg-background px-2.5 text-[12px] text-foreground"
              placeholder="Search people and teams…"
              value={
                picked
                  ? `${picked.label} (${picked.subjectType.toLowerCase()})`
                  : query
              }
              onChange={(event) => {
                setPicked(null);
                setQuery(event.target.value);
              }}
            />
            {!picked && results.length > 0 ? (
              <ul className="max-h-40 divide-y divide-separator overflow-y-auto rounded-md border border-separator bg-background text-[12px]">
                {results.map((subject) => (
                  <li key={`${subject.subjectType}-${subject.id}`}>
                    <button
                      className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left hover:bg-default/60"
                      type="button"
                      onClick={() => setPicked(subject)}
                    >
                      <span
                        className="truncate font-medium text-foreground"
                        title={subject.label}
                      >
                        {subject.label}
                      </span>
                      <span className="shrink-0 text-muted">
                        {subject.subjectType.toLowerCase()}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Capability"
                className="h-8 rounded-md border border-separator bg-background px-2 text-[12px] text-foreground"
                value={capability}
                onChange={(event) => setCapability(event.target.value as never)}
              >
                {CAPABILITIES.map((cap) => (
                  <option key={cap} value={cap}>
                    {cap}
                  </option>
                ))}
              </select>
              <input
                aria-label="Expires in days"
                className="h-8 min-w-20 flex-1 rounded-md border border-separator bg-background px-2 text-[12px] text-foreground"
                min="1"
                placeholder="Expires (days)"
                type="number"
                value={expiryDays}
                onChange={(event) => setExpiryDays(event.target.value)}
              />
              <button
                className="h-8 rounded-md bg-accent px-3 text-[12px] font-medium text-accent-foreground disabled:opacity-50"
                disabled={!picked || busy}
                type="button"
                onClick={() => void addGrant()}
              >
                Add grant
              </button>
            </div>
            {message ? (
              <p className="text-[12px] text-danger" role="alert">
                {message}
              </p>
            ) : null}
          </div>
        </>
      ) : null}
    </section>
  );
}
