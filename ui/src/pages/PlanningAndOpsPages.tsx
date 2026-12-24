import { type FormEvent, useEffect, useState } from "react";
import { useOutletContext } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, invokeTauri, type Team } from "../lib/api";

export function SearchPage() {
  const { team } = useOutletContext<{ team: Team }>();
  const [q, setQ] = useState("");
  const res = useQuery({
    queryKey: ["search", team.id, q],
    queryFn: () =>
      apiFetch<{ results: Array<{ id: string; kind: string; identifier?: string; title: string; snippet: string }> }>(
        `/api/teams/${team.id}/search?q=${encodeURIComponent(q)}`,
      ),
  });

  return (
    <div className="p-6">
      <h1 className="text-base font-semibold">Search (SQLite FTS5)</h1>
      <p className="mt-0.5 text-xs text-muted">
        Supports filters like <code className="font-mono">type:issue</code> or quoted phrases.
      </p>
      <input
        className="mt-4 w-full max-w-xl rounded-md border border-separator bg-overlay px-3 py-2 text-sm focus:border-accent focus:outline-none"
        onChange={(e) => setQ(e.target.value)}
        placeholder="Search issues, comments, projects…"
        value={q}
      />
      <div className="mt-4 space-y-2">
        {(res.data?.results ?? []).map((hit) => (
          <div
            key={hit.id}
            className="rounded-lg border border-separator bg-overlay p-3"
          >
            <div className="flex items-center gap-2 text-xs">
              <span className="rounded-full bg-default px-2 py-0.5 font-mono text-[11px] text-muted">
                {hit.kind}
              </span>
              {hit.identifier && (
                <span className="font-mono text-muted">{hit.identifier}</span>
              )}
              <span className="font-medium text-foreground">{hit.title}</span>
            </div>
            {hit.snippet && <p className="mt-1 text-xs text-muted">{hit.snippet}</p>}
          </div>
        ))}
      </div>
    </div>
  );
}

export function SimpleResourcePage({
  title,
  endpoint,
  listKey,
  createLabel,
  extraFields,
}: {
  title: string;
  endpoint: string;
  listKey: string;
  createLabel?: string;
  extraFields?: Record<string, string>;
}) {
  const { team } = useOutletContext<{ team: Team }>();
  const qc = useQueryClient();
  const [name, setName] = useState("");

  const query = useQuery({
    queryKey: [endpoint, team.id],
    queryFn: () =>
      apiFetch<Record<string, Array<Record<string, unknown>>>>(
        `/api/teams/${team.id}/${endpoint}`,
      ),
  });

  const createMut = useMutation({
    mutationFn: () =>
      apiFetch(`/api/teams/${team.id}/${endpoint}`, {
        method: "POST",
        body: JSON.stringify({
          name,
          title: name,
          ...extraFields,
        }),
      }),
    onSuccess: () => {
      setName("");
      void qc.invalidateQueries({ queryKey: [endpoint, team.id] });
    },
  });

  const items = query.data?.[listKey] ?? [];

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (name.trim()) createMut.mutate();
  };

  return (
    <div className="p-6">
      <div className="flex items-center justify-between">
        <h1 className="text-base font-semibold">{title}</h1>
        {createLabel && (
          <form className="flex gap-2" onSubmit={handleSubmit}>
            <input
              className="rounded-md border border-separator bg-overlay px-3 py-1.5 text-xs focus:border-accent focus:outline-none"
              onChange={(e) => setName(e.target.value)}
              placeholder={`${createLabel}…`}
              value={name}
            />
            <button
              className="rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-accent-foreground"
              type="submit"
            >
              Add
            </button>
          </form>
        )}
      </div>

      <div className="mt-4 space-y-2">
        {items.map((item, idx) => (
          <div
            key={String(item.id ?? item.issueId ?? idx)}
            className="flex items-center justify-between rounded-lg border border-separator bg-overlay px-4 py-3 text-xs"
          >
            <div>
              <div className="font-medium text-foreground">
                {String(item.name ?? item.title ?? item.identifier ?? item.issueId ?? "Item")}
              </div>
              <div className="mt-0.5 font-mono text-[11px] text-muted">
                {String(item.status ?? item.state ?? item.type ?? item.health ?? item.domain ?? "")}
              </div>
            </div>
            <span className="font-mono text-[11px] text-muted">
              {String(item.createdAt ?? item.updatedAt ?? "").slice(0, 10)}
            </span>
          </div>
        ))}
        {items.length === 0 && (
          <div className="rounded-lg border border-separator bg-surface p-6 text-center text-xs text-muted">
            No {title.toLowerCase()} yet.
          </div>
        )}
      </div>
    </div>
  );
}

export function AnalyticsPage() {
  const { team } = useOutletContext<{ team: Team }>();
  const analytics = useQuery({
    queryKey: ["analytics", team.id],
    queryFn: () =>
      apiFetch<{
        totalIssues: number;
        completedIssues: number;
        completionRate: number;
        byStatus: Record<string, number>;
        byPriority: Record<string, number>;
      }>(`/api/teams/${team.id}/analytics`),
  });

  const flow = useQuery({
    queryKey: ["flow", team.id],
    queryFn: () =>
      apiFetch<{ completedCycleCount: number; averageCycleTimeHours: number }>(
        `/api/teams/${team.id}/flow`,
      ),
  });

  return (
    <div className="p-6">
      <div className="flex items-center justify-between">
        <h1 className="text-base font-semibold">Analytics & Flow</h1>
        <a
          className="rounded-md border border-separator bg-overlay px-3 py-1.5 text-xs font-medium hover:bg-default"
          href={`/api/teams/${team.id}/export`}
        >
          Export CSV
        </a>
      </div>
      <div className="mt-4 grid grid-cols-3 gap-4">
        <div className="rounded-lg border border-separator bg-overlay p-4">
          <div className="text-xs text-muted">Total Issues</div>
          <div className="mt-1 font-mono text-2xl font-semibold">
            {analytics.data?.totalIssues ?? 0}
          </div>
        </div>
        <div className="rounded-lg border border-separator bg-overlay p-4">
          <div className="text-xs text-muted">Completion Rate</div>
          <div className="mt-1 font-mono text-2xl font-semibold text-success">
            {(analytics.data?.completionRate ?? 0).toFixed(1)}%
          </div>
        </div>
        <div className="rounded-lg border border-separator bg-overlay p-4">
          <div className="text-xs text-muted">Avg Cycle Time</div>
          <div className="mt-1 font-mono text-2xl font-semibold">
            {(flow.data?.averageCycleTimeHours ?? 0).toFixed(1)}h
          </div>
        </div>
      </div>
    </div>
  );
}

export function SettingsPage() {
  const { team } = useOutletContext<{ team: Team }>();
  const qc = useQueryClient();
  const [keyName, setKeyName] = useState("Cursor MCP");
  const [createdKey, setCreatedKey] = useState<string | null>(null);
  const [mcpStatus, setMcpStatus] = useState<string | null>(null);
  const [backupMsg, setBackupMsg] = useState<string | null>(null);
  const [desktopStatus, setDesktopStatus] = useState<{
    version: string;
    dataDir: string;
    runInBackground: boolean;
    autostartEnabled: boolean;
    keyringAvailable: boolean;
  } | null>(null);

  useEffect(() => {
    void invokeTauri<typeof desktopStatus>("get_desktop_status").then((st) => {
      if (st) setDesktopStatus(st);
    });
  }, []);

  const keysQuery = useQuery({
    queryKey: ["api-keys", team.id],
    queryFn: () =>
      apiFetch<{ apiKeys: Array<{ id: string; name: string; prefix: string; role: string }> }>(
        `/api/teams/${team.id}/api-keys`,
      ),
  });

  const diagQuery = useQuery({
    queryKey: ["diagnostics", team.id],
    queryFn: () => apiFetch<Record<string, unknown>>(`/api/teams/${team.id}/diagnostics`),
  });

  const createKey = async () => {
    const res = await apiFetch<{ key: string }>(`/api/teams/${team.id}/api-keys`, {
      method: "POST",
      body: JSON.stringify({ name: keyName, role: "MEMBER" }),
    });
    setCreatedKey(res.key);
    void qc.invalidateQueries({ queryKey: ["api-keys", team.id] });
  };

  const installMcp = async (client: string) => {
    if (!createdKey) {
      setMcpStatus("Create an API key above first so we can write it into the client config.");
      return;
    }
    const path = await invokeTauri<string>("setup_mcp_client", {
      client,
      apiKey: createdKey,
    });
    setMcpStatus(
      path
        ? `Configured ${client} MCP at ${path}`
        : `Run CLI: verk setup-mcp --client ${client} --api-key <key> --write`,
    );
  };

  const runBackup = async () => {
    const res = await apiFetch<{ path: string; bytes: number }>(
      `/api/teams/${team.id}/backups`,
      { method: "POST" },
    );
    setBackupMsg(`Backup saved to ${res.path} (${res.bytes} bytes)`);
  };

  return (
    <div className="max-w-3xl space-y-6 p-6">
      <h1 className="text-base font-semibold">Settings & Native Desktop</h1>

      {/* API Keys & One-Click MCP Setup */}
      <section className="rounded-xl border border-separator bg-overlay p-4">
        <h2 className="text-sm font-semibold">API Keys & One-Click MCP Setup</h2>
        <p className="mt-1 text-xs text-muted">
          Connect Cursor, Claude Desktop, Codex, or VS Code to{" "}
          <code className="font-mono">http://localhost:23817/api/mcp</code>.
        </p>
        <div className="mt-3 flex gap-2">
          <input
            className="flex-1 rounded-md border border-separator bg-background px-3 py-1.5 text-xs"
            onChange={(e) => setKeyName(e.target.value)}
            value={keyName}
          />
          <button
            className="rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-accent-foreground"
            onClick={createKey}
            type="button"
          >
            Create API key
          </button>
        </div>

        {createdKey && (
          <div className="mt-3 rounded-md border border-accent/40 bg-accent/10 p-3 font-mono text-xs">
            <div className="text-muted">Copy now (shown once):</div>
            <div className="mt-1 break-all font-semibold text-foreground">{createdKey}</div>
            <div className="mt-2 flex flex-wrap gap-2">
              {["cursor", "claude", "codex", "vscode", "windsurf"].map((c) => (
                <button
                  key={c}
                  className="rounded-md border border-separator bg-overlay px-2.5 py-1 text-xs hover:bg-default"
                  onClick={() => void installMcp(c)}
                  type="button"
                >
                  Configure {c}
                </button>
              ))}
            </div>
          </div>
        )}
        {mcpStatus && <p className="mt-2 text-xs text-success">{mcpStatus}</p>}

        <div className="mt-3 space-y-1.5">
          {(keysQuery.data?.apiKeys ?? []).map((k) => (
            <div
              key={k.id}
              className="flex items-center justify-between rounded-md border border-separator bg-surface px-3 py-2 text-xs"
            >
              <span>
                <strong>{k.name}</strong>{" "}
                <span className="font-mono text-muted">({k.prefix}…)</span>
              </span>
              <span className="font-mono text-muted">{k.role}</span>
            </div>
          ))}
        </div>
      </section>

      {/* Native Desktop Controls */}
      {desktopStatus && (
        <section className="rounded-xl border border-separator bg-overlay p-4">
          <h2 className="text-sm font-semibold">Desktop Integration</h2>
          <div className="mt-2 space-y-2 text-xs">
            <div className="text-muted">
              Data folder: <code className="font-mono">{desktopStatus.dataDir}</code>
            </div>
            <label className="flex items-center gap-2">
              <input
                checked={desktopStatus.runInBackground}
                onChange={(e) => {
                  const val = e.target.checked;
                  void invokeTauri("set_background_mode", { enabled: val });
                  setDesktopStatus({ ...desktopStatus, runInBackground: val });
                }}
                type="checkbox"
              />
              Keep running in system tray when closing main window
            </label>
            <label className="flex items-center gap-2">
              <input
                checked={desktopStatus.autostartEnabled}
                onChange={(e) => {
                  const val = e.target.checked;
                  void invokeTauri("set_autostart", { enabled: val });
                  setDesktopStatus({ ...desktopStatus, autostartEnabled: val });
                }}
                type="checkbox"
              />
              Start Verk automatically at login
            </label>
          </div>
        </section>
      )}

      {/* Backup & Diagnostics */}
      <section className="rounded-xl border border-separator bg-overlay p-4">
        <h2 className="text-sm font-semibold">Backup, Recovery & Diagnostics</h2>
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            className="rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-accent-foreground"
            onClick={runBackup}
            type="button"
          >
            Backup SQLite Database Now
          </button>
          <a
            className="rounded-md border border-separator bg-surface px-3 py-1.5 text-xs font-medium hover:bg-default"
            href={`/api/teams/${team.id}/diagnostics/bundle`}
          >
            Download Redacted Diagnostics ZIP
          </a>
        </div>
        {backupMsg && <p className="mt-2 font-mono text-xs text-success">{backupMsg}</p>}
        {diagQuery.data && (
          <pre className="mt-3 max-h-60 overflow-auto rounded-md border border-separator bg-surface p-3 font-mono text-[11px] text-muted">
            {JSON.stringify(diagQuery.data, null, 2)}
          </pre>
        )}
      </section>
    </div>
  );
}