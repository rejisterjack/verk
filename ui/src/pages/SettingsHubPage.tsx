import { type FormEvent, useEffect, useState } from "react";
import { useOutletContext } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, invokeTauri, type Team } from "../lib/api";

type Tab = "workflow" | "members" | "automations" | "import" | "security" | "desktop";

export function SettingsHubPage() {
  const { team } = useOutletContext<{ team: Team }>();
  const qc = useQueryClient();
  const [tab, setTab] = useState<Tab>("desktop");

  // Workflow & Labels
  const [statusName, setStatusName] = useState("");
  const [statusType, setStatusType] = useState("started");
  const [labelName, setLabelName] = useState("");

  // Members
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState("MEMBER");
  const [inviteMsg, setInviteMsg] = useState<string | null>(null);

  // Automations & Webhooks
  const [autoName, setAutoName] = useState("");
  const [autoTrigger, setAutoTrigger] = useState("issue_created");
  const [hookUrl, setHookUrl] = useState("");
  const [hookFormat, setHookFormat] = useState("verk");

  // CSV Import
  const [csvText, setCsvText] = useState("Title,Status,Priority\nSample imported task,TODO,HIGH");
  const [csvReport, setCsvReport] = useState<string | null>(null);

  // Security / 2FA
  const [twoFaSecret, setTwoFaSecret] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [twoFaCode, setTwoFaCode] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [secMsg, setSecMsg] = useState<string | null>(null);

  // API Keys, MCP & Desktop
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

  const workflowQ = useQuery({
    queryKey: ["workflow", team.id],
    enabled: tab === "workflow",
    queryFn: () =>
      apiFetch<{ statuses: Array<{ id: string; name: string; type: string; color: string }> }>(
        `/api/teams/${team.id}/workflow`,
      ),
  });
  const labelsQ = useQuery({
    queryKey: ["labels", team.id],
    enabled: tab === "workflow",
    queryFn: () =>
      apiFetch<{ labels: Array<{ id: string; name: string; color: string }> }>(
        `/api/teams/${team.id}/labels`,
      ),
  });
  const membersQ = useQuery({
    queryKey: ["members", team.id],
    enabled: tab === "members",
    queryFn: () =>
      apiFetch<{ members: Array<{ id: string; email: string; name: string | null; role: string }> }>(
        `/api/teams/${team.id}/members`,
      ),
  });
  const autosQ = useQuery({
    queryKey: ["automations", team.id],
    enabled: tab === "automations",
    queryFn: () =>
      apiFetch<{ automations: Array<{ id: string; name: string; trigger: string; enabled: boolean; runCount: number }> }>(
        `/api/teams/${team.id}/automations`,
      ),
  });
  const hooksQ = useQuery({
    queryKey: ["webhooks", team.id],
    enabled: tab === "automations",
    queryFn: () =>
      apiFetch<{ webhooks: Array<{ id: string; url: string; format: string; enabled: boolean }> }>(
        `/api/teams/${team.id}/webhooks`,
      ),
  });
  const keysQ = useQuery({
    queryKey: ["api-keys", team.id],
    enabled: tab === "desktop",
    queryFn: () =>
      apiFetch<{ apiKeys: Array<{ id: string; name: string; prefix: string; role: string }> }>(
        `/api/teams/${team.id}/api-keys`,
      ),
  });
  const diagQ = useQuery({
    queryKey: ["diagnostics", team.id],
    enabled: tab === "desktop",
    queryFn: () => apiFetch<Record<string, unknown>>(`/api/teams/${team.id}/diagnostics`),
  });

  const addStatusMut = useMutation({
    mutationFn: () =>
      apiFetch(`/api/teams/${team.id}/workflow`, {
        method: "POST",
        body: JSON.stringify({ name: statusName, type: statusType }),
      }),
    onSuccess: () => {
      setStatusName("");
      void qc.invalidateQueries({ queryKey: ["workflow", team.id] });
    },
  });

  const addLabelMut = useMutation({
    mutationFn: () =>
      apiFetch(`/api/teams/${team.id}/labels`, {
        method: "POST",
        body: JSON.stringify({ name: labelName }),
      }),
    onSuccess: () => {
      setLabelName("");
      void qc.invalidateQueries({ queryKey: ["labels", team.id] });
    },
  });

  const tabs: Array<{ id: Tab; label: string }> = [
    { id: "desktop", label: "API Keys, MCP & Desktop" },
    { id: "workflow", label: "Workflow & Labels" },
    { id: "members", label: "Members" },
    { id: "automations", label: "Automations & Webhooks" },
    { id: "import", label: "CSV Import / Export" },
    { id: "security", label: "Security & 2FA" },
  ];

  return (
    <div className="max-w-4xl space-y-6 p-6">
      <div>
        <h1 className="text-base font-semibold">Settings & Operations</h1>
        <div className="mt-3 flex flex-wrap gap-1 border-b border-separator pb-2">
          {tabs.map((t) => (
            <button
              key={t.id}
              className={`rounded-md px-3 py-1.5 text-xs ${
                tab === t.id
                  ? "bg-default font-medium text-foreground"
                  : "text-muted hover:bg-default/60 hover:text-foreground"
              }`}
              onClick={() => setTab(t.id)}
              type="button"
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {tab === "desktop" && (
        <div className="space-y-4">
          <section className="rounded-xl border border-separator bg-overlay p-4">
            <h2 className="text-sm font-semibold">API Keys & One-Click MCP Setup</h2>
            <div className="mt-3 flex gap-2">
              <input
                className="flex-1 rounded-md border border-separator bg-background px-3 py-1.5 text-xs"
                onChange={(e) => setKeyName(e.target.value)}
                value={keyName}
              />
              <button
                className="rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-accent-foreground"
                onClick={async () => {
                  const res = await apiFetch<{ key: string }>(`/api/teams/${team.id}/api-keys`, {
                    method: "POST",
                    body: JSON.stringify({ name: keyName, role: "MEMBER" }),
                  });
                  setCreatedKey(res.key);
                  void qc.invalidateQueries({ queryKey: ["api-keys", team.id] });
                }}
                type="button"
              >
                Create API key
              </button>
            </div>

            {createdKey && (
              <div className="mt-3 rounded-md border border-accent/40 bg-accent/10 p-3 font-mono text-xs">
                <div className="break-all font-semibold">{createdKey}</div>
                <div className="mt-2 flex flex-wrap gap-2">
                  {["cursor", "claude", "codex", "vscode", "windsurf"].map((c) => (
                    <button
                      key={c}
                      className="rounded-md border border-separator bg-overlay px-2.5 py-1 text-xs hover:bg-default"
                      onClick={async () => {
                        const path = await invokeTauri<string>("setup_mcp_client", {
                          client: c,
                          apiKey: createdKey,
                        });
                        setMcpStatus(
                          path
                            ? `Configured ${c} MCP at ${path}`
                            : `Run CLI: verk setup-mcp --client ${c} --api-key ${createdKey} --write`,
                        );
                      }}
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
              {(keysQ.data?.apiKeys ?? []).map((k) => (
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

          {desktopStatus && (
            <section className="rounded-xl border border-separator bg-overlay p-4 text-xs">
              <h2 className="text-sm font-semibold">Native Desktop Controls</h2>
              <div className="mt-2 space-y-2">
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
                  Keep running in system tray on window close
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

          <section className="rounded-xl border border-separator bg-overlay p-4">
            <h2 className="text-sm font-semibold">Backup, Recovery & Diagnostics</h2>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                className="rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-accent-foreground"
                onClick={async () => {
                  const res = await apiFetch<{ path: string; bytes: number }>(
                    `/api/teams/${team.id}/backups`,
                    { method: "POST" },
                  );
                  setBackupMsg(`Saved ${res.path} (${res.bytes} bytes)`);
                }}
                type="button"
              >
                Backup SQLite Now
              </button>
              <a
                className="rounded-md border border-separator bg-surface px-3 py-1.5 text-xs font-medium hover:bg-default"
                href={`/api/teams/${team.id}/diagnostics/bundle`}
              >
                Download Redacted Diagnostics ZIP
              </a>
            </div>
            {backupMsg && <p className="mt-2 font-mono text-xs text-success">{backupMsg}</p>}
            {diagQ.data && (
              <pre className="mt-3 max-h-56 overflow-auto rounded-md border border-separator bg-surface p-3 font-mono text-[11px] text-muted">
                {JSON.stringify(diagQ.data, null, 2)}
              </pre>
            )}
          </section>
        </div>
      )}

      {tab === "workflow" && (
        <div className="grid gap-4 md:grid-cols-2">
          <section className="rounded-xl border border-separator bg-overlay p-4">
            <h2 className="text-sm font-semibold">Workflow Statuses</h2>
            <form
              className="mt-3 flex gap-1.5"
              onSubmit={(e: FormEvent) => {
                e.preventDefault();
                if (statusName.trim()) addStatusMut.mutate();
              }}
            >
              <input
                className="flex-1 rounded-md border border-separator bg-background px-2.5 py-1.5 text-xs"
                onChange={(e) => setStatusName(e.target.value)}
                placeholder="Status name (e.g. QA Review)…"
                value={statusName}
              />
              <select
                className="rounded-md border border-separator bg-background px-2 py-1.5 text-xs"
                onChange={(e) => setStatusType(e.target.value)}
                value={statusType}
              >
                <option value="backlog">backlog</option>
                <option value="unstarted">unstarted</option>
                <option value="started">started</option>
                <option value="completed">completed</option>
                <option value="canceled">canceled</option>
              </select>
              <button
                className="rounded-md bg-accent px-2.5 py-1.5 text-xs text-accent-foreground"
                type="submit"
              >
                Add
              </button>
            </form>
            <div className="mt-3 space-y-1.5">
              {(workflowQ.data?.statuses ?? []).map((s) => (
                <div
                  key={s.id}
                  className="flex items-center justify-between rounded-md border border-separator bg-surface px-3 py-1.5 text-xs"
                >
                  <span>{s.name}</span>
                  <span className="font-mono text-[11px] text-muted">{s.type}</span>
                </div>
              ))}
            </div>
          </section>

          <section className="rounded-xl border border-separator bg-overlay p-4">
            <h2 className="text-sm font-semibold">Labels</h2>
            <form
              className="mt-3 flex gap-1.5"
              onSubmit={(e: FormEvent) => {
                e.preventDefault();
                if (labelName.trim()) addLabelMut.mutate();
              }}
            >
              <input
                className="flex-1 rounded-md border border-separator bg-background px-2.5 py-1.5 text-xs"
                onChange={(e) => setLabelName(e.target.value)}
                placeholder="New label name…"
                value={labelName}
              />
              <button
                className="rounded-md bg-accent px-2.5 py-1.5 text-xs text-accent-foreground"
                type="submit"
              >
                Add
              </button>
            </form>
            <div className="mt-3 flex flex-wrap gap-1.5">
              {(labelsQ.data?.labels ?? []).map((l) => (
                <span
                  key={l.id}
                  className="rounded-full border border-separator bg-surface px-2.5 py-1 text-xs"
                >
                  {l.name}
                </span>
              ))}
            </div>
          </section>
        </div>
      )}

      {tab === "members" && (
        <section className="rounded-xl border border-separator bg-overlay p-4">
          <h2 className="text-sm font-semibold">Team Members & Invites</h2>
          <form
            className="mt-3 flex flex-wrap gap-2"
            onSubmit={async (e) => {
              e.preventDefault();
              const res = await apiFetch<{ token: string }>(`/api/teams/${team.id}/invites`, {
                method: "POST",
                body: JSON.stringify({ email: inviteEmail, role: inviteRole }),
              });
              setInviteMsg(`Invite token generated for ${inviteEmail}: ${res.token}`);
              setInviteEmail("");
            }}
          >
            <input
              className="flex-1 rounded-md border border-separator bg-background px-3 py-1.5 text-xs"
              onChange={(e) => setInviteEmail(e.target.value)}
              placeholder="teammate@company.com"
              required
              type="email"
              value={inviteEmail}
            />
            <select
              className="rounded-md border border-separator bg-background px-2 py-1.5 text-xs"
              onChange={(e) => setInviteRole(e.target.value)}
              value={inviteRole}
            >
              <option value="ADMIN">ADMIN</option>
              <option value="MEMBER">MEMBER</option>
              <option value="GUEST">GUEST</option>
            </select>
            <button
              className="rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-accent-foreground"
              type="submit"
            >
              Invite
            </button>
          </form>
          {inviteMsg && (
            <p className="mt-2 break-all font-mono text-[11px] text-success">{inviteMsg}</p>
          )}
          <div className="mt-4 space-y-1.5">
            {(membersQ.data?.members ?? []).map((m) => (
              <div
                key={m.id}
                className="flex items-center justify-between rounded-md border border-separator bg-surface px-3 py-2 text-xs"
              >
                <span>
                  <strong>{m.name || m.email}</strong>{" "}
                  <span className="text-muted">({m.email})</span>
                </span>
                <span className="font-mono text-muted">{m.role}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      {tab === "automations" && (
        <div className="space-y-4">
          <section className="rounded-xl border border-separator bg-overlay p-4">
            <h2 className="text-sm font-semibold">Automations</h2>
            <form
              className="mt-3 flex gap-2"
              onSubmit={async (e) => {
                e.preventDefault();
                await apiFetch(`/api/teams/${team.id}/automations`, {
                  method: "POST",
                  body: JSON.stringify({
                    name: autoName,
                    trigger: autoTrigger,
                    actions: [{ type: "set_priority", priority: "HIGH" }],
                  }),
                });
                setAutoName("");
                void qc.invalidateQueries({ queryKey: ["automations", team.id] });
              }}
            >
              <input
                className="flex-1 rounded-md border border-separator bg-background px-3 py-1.5 text-xs"
                onChange={(e) => setAutoName(e.target.value)}
                placeholder="Automation rule name…"
                required
                value={autoName}
              />
              <select
                className="rounded-md border border-separator bg-background px-2 py-1.5 text-xs"
                onChange={(e) => setAutoTrigger(e.target.value)}
                value={autoTrigger}
              >
                <option value="issue_created">On issue created</option>
                <option value="status_changed">On status changed</option>
                <option value="comment_created">On comment created</option>
              </select>
              <button
                className="rounded-md bg-accent px-3 py-1.5 text-xs text-accent-foreground"
                type="submit"
              >
                Add Rule
              </button>
            </form>
            <div className="mt-3 space-y-1.5">
              {(autosQ.data?.automations ?? []).map((a) => (
                <div
                  key={a.id}
                  className="flex items-center justify-between rounded-md border border-separator bg-surface px-3 py-2 text-xs"
                >
                  <span>
                    <strong>{a.name}</strong> · <span className="font-mono text-muted">{a.trigger}</span> ({a.runCount} runs)
                  </span>
                  <span className="font-mono text-muted">{a.enabled ? "ON" : "OFF"}</span>
                </div>
              ))}
            </div>
          </section>

          <section className="rounded-xl border border-separator bg-overlay p-4">
            <h2 className="text-sm font-semibold">Outbound Webhooks (Verk & Linear Envelopes)</h2>
            <form
              className="mt-3 flex gap-2"
              onSubmit={async (e) => {
                e.preventDefault();
                await apiFetch(`/api/teams/${team.id}/webhooks`, {
                  method: "POST",
                  body: JSON.stringify({ url: hookUrl, format: hookFormat }),
                });
                setHookUrl("");
                void qc.invalidateQueries({ queryKey: ["webhooks", team.id] });
              }}
            >
              <input
                className="flex-1 rounded-md border border-separator bg-background px-3 py-1.5 font-mono text-xs"
                onChange={(e) => setHookUrl(e.target.value)}
                placeholder="https://hooks.example.com/verk"
                required
                type="url"
                value={hookUrl}
              />
              <select
                className="rounded-md border border-separator bg-background px-2 py-1.5 text-xs"
                onChange={(e) => setHookFormat(e.target.value)}
                value={hookFormat}
              >
                <option value="verk">Verk format</option>
                <option value="linear">Linear format</option>
              </select>
              <button
                className="rounded-md bg-accent px-3 py-1.5 text-xs text-accent-foreground"
                type="submit"
              >
                Create
              </button>
            </form>
            <div className="mt-3 space-y-1.5">
              {(hooksQ.data?.webhooks ?? []).map((w) => (
                <div
                  key={w.id}
                  className="flex items-center justify-between rounded-md border border-separator bg-surface px-3 py-2 font-mono text-xs"
                >
                  <span className="truncate">{w.url}</span>
                  <span className="text-muted">{w.format}</span>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {tab === "import" && (
        <section className="rounded-xl border border-separator bg-overlay p-4">
          <h2 className="text-sm font-semibold">CSV Import & Export</h2>
          <textarea
            className="mt-3 h-36 w-full rounded-md border border-separator bg-background p-3 font-mono text-xs"
            onChange={(e) => setCsvText(e.target.value)}
            value={csvText}
          />
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              className="rounded-md border border-separator bg-surface px-3 py-1.5 text-xs hover:bg-default"
              onClick={async () => {
                const prev = await apiFetch<{ headers: string[]; totalRows: number }>(
                  `/api/teams/${team.id}/import/csv/preview`,
                  { method: "POST", body: JSON.stringify({ csv: csvText }) },
                );
                setCsvReport(
                  `Preview: ${prev.totalRows} row(s), columns: ${prev.headers.join(", ")}`,
                );
              }}
              type="button"
            >
              Preview CSV
            </button>
            <button
              className="rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-accent-foreground"
              onClick={async () => {
                const res = await apiFetch<{ created: number; skipped: number }>(
                  `/api/teams/${team.id}/import/csv`,
                  { method: "POST", body: JSON.stringify({ csv: csvText }) },
                );
                setCsvReport(`Imported ${res.created} issue(s) (${res.skipped} skipped).`);
                void qc.invalidateQueries({ queryKey: ["issues", team.id] });
              }}
              type="button"
            >
              Import Issues
            </button>
            <a
              className="rounded-md border border-separator bg-surface px-3 py-1.5 text-xs hover:bg-default"
              href={`/api/teams/${team.id}/export`}
            >
              Export All Issues CSV
            </a>
          </div>
          {csvReport && <p className="mt-2 text-xs text-success">{csvReport}</p>}
        </section>
      )}

      {tab === "security" && (
        <section className="rounded-xl border border-separator bg-overlay p-4">
          <h2 className="text-sm font-semibold">Two-Factor Authentication (TOTP)</h2>
          <p className="mt-1 text-xs text-muted">
            Protect your local account with any RFC 6238 authenticator app.
          </p>
          <div className="mt-3 flex gap-2">
            <button
              className="rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-accent-foreground"
              onClick={async () => {
                const res = await apiFetch<{ secret: string; otpauthUrl: string }>(
                  "/api/account/two-factor/begin",
                  { method: "POST" },
                );
                setTwoFaSecret(res);
                setSecMsg(null);
              }}
              type="button"
            >
              Begin 2FA Setup
            </button>
            <button
              className="rounded-md border border-danger/40 bg-danger/10 px-3 py-1.5 text-xs text-danger"
              onClick={async () => {
                await apiFetch("/api/account/two-factor/disable", { method: "POST" });
                setTwoFaSecret(null);
                setRecoveryCodes(null);
                setSecMsg("2FA disabled.");
              }}
              type="button"
            >
              Disable 2FA
            </button>
          </div>

          {twoFaSecret && (
            <div className="mt-3 space-y-2 rounded-md border border-separator bg-surface p-3 text-xs">
              <div>
                Secret: <code className="font-mono font-semibold">{twoFaSecret.secret}</code>
              </div>
              <div className="flex gap-2">
                <input
                  className="w-40 rounded-md border border-separator bg-background px-2.5 py-1 font-mono text-xs"
                  onChange={(e) => setTwoFaCode(e.target.value)}
                  placeholder="6-digit code"
                  value={twoFaCode}
                />
                <button
                  className="rounded-md bg-accent px-3 py-1 text-xs text-accent-foreground"
                  onClick={async () => {
                    const res = await apiFetch<{ recoveryCodes: string[] }>(
                      "/api/account/two-factor/confirm",
                      { method: "POST", body: JSON.stringify({ code: twoFaCode }) },
                    );
                    setRecoveryCodes(res.recoveryCodes);
                    setSecMsg("2FA enabled! Save your recovery codes below.");
                  }}
                  type="button"
                >
                  Confirm
                </button>
              </div>
            </div>
          )}

          {recoveryCodes && (
            <pre className="mt-3 rounded-md border border-accent/40 bg-accent/10 p-3 font-mono text-xs">
              {recoveryCodes.join("\n")}
            </pre>
          )}
          {secMsg && <p className="mt-2 text-xs text-success">{secMsg}</p>}
        </section>
      )}
    </div>
  );
}