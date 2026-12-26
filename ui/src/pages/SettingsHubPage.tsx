import { DataTransfer } from "../components/DataTransfer";
import { LoadError } from "../components/UI";
import { useReportError } from "../components/Toast";
import { type FormEvent, type ReactNode, useEffect, useState } from "react";
import { useOutletContext, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { check, type DownloadEvent, type Update } from "@tauri-apps/plugin-updater";
import { apiFetch, invokeTauri, type Team } from "../lib/api";
import { ACCENT_OPTIONS, type ThemeMode, useAppearance } from "../lib/appearance";
import {
  IconBolt,
  IconCheck,
  IconDatabase,
  IconDownload,
  IconKey,
  IconMonitor,
  IconMoon,
  IconPalette,
  IconPlus,
  IconSettings,
  IconShield,
  IconSun,
  IconUsers,
  StatusIcon,
} from "../components/Icons";
import { useToast } from "../components/Toast";
import { Avatar, Badge, Button, CopyButton, PageHeader, Switch } from "../components/UI";

function hookHost(url: string) {
  try {
    return new URL(url).hostname;
  } catch {
    return "Webhook";
  }
}

type Tab =
  | "appearance"
  | "integrations"
  | "desktop"
  | "workflow"
  | "members"
  | "automations"
  | "import"
  | "security";

export function SettingsHubPage() {
  const { team } = useOutletContext<{ team: Team }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const qc = useQueryClient();
  const { toast } = useToast();
  const reportError = useReportError();
  const { prefs, update } = useAppearance();
  const canAdminister = team.role === "OWNER" || team.role === "ADMIN";

  const requested = searchParams.get("tab");
  const adminTabs: Tab[] = ["integrations", "workflow", "members", "automations", "import"];
  const requestedTab = [
    "desktop",
    ...adminTabs,
    "security",
  ].includes(requested ?? "")
    ? (requested as Tab)
    : "appearance";
  const tab = !canAdminister && adminTabs.includes(requestedTab) ? "appearance" : requestedTab;

  // Workflow & Labels
  const [statusName, setStatusName] = useState("");
  const [statusType, setStatusType] = useState("started");
  const [labelName, setLabelName] = useState("");

  // Members
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState("MEMBER");
  const [inviteToken, setInviteToken] = useState<string | null>(null);

  // Automations & Webhooks
  const [autoName, setAutoName] = useState("");
  const [autoTrigger, setAutoTrigger] = useState("issue_created");
  const [hookUrl, setHookUrl] = useState("");
  const [hookFormat, setHookFormat] = useState("verk");

  // Security / 2FA
  const [twoFaSecret, setTwoFaSecret] = useState<{
    secret: string;
    otpauthUrl: string;
  } | null>(null);
  const [twoFaCode, setTwoFaCode] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);

  // API Keys, MCP & Desktop
  const [keyName, setKeyName] = useState("Cursor MCP");
  const [createdKey, setCreatedKey] = useState<string | null>(null);
  const [mcpStatus, setMcpStatus] = useState<string | null>(null);
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupMsg, setBackupMsg] = useState<string | null>(null);
  const [desktopStatus, setDesktopStatus] = useState<{
    version: string;
    dataDir: string;
    runInBackground: boolean;
    autostartEnabled: boolean;
    keyringAvailable: boolean;
  } | null>(null);
  const [availableUpdate, setAvailableUpdate] = useState<Update | null>(null);
  const [updateState, setUpdateState] = useState<
    | "idle"
    | "checking"
    | "current"
    | "available"
    | "backing-up"
    | "downloading"
    | "downloaded"
    | "installing"
    | "installed"
  >("idle");
  const [downloadedBytes, setDownloadedBytes] = useState(0);
  const [downloadBytesTotal, setDownloadBytesTotal] = useState<number | null>(null);

  useEffect(() => {
    void invokeTauri<typeof desktopStatus>("get_desktop_status")
      .then((st) => {
        if (st) setDesktopStatus(st);
      })
      .catch(() => setDesktopStatus(null));
  }, []);

  const workflowQ = useQuery({
    queryKey: ["workflow", team.id],
    enabled: tab === "workflow",
    queryFn: () =>
      apiFetch<{
        statuses: Array<{ id: string; name: string; type: string; color: string }>;
      }>(`/api/teams/${team.id}/workflow`),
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
      apiFetch<{
        members: Array<{ id: string; email: string; name: string | null; role: string }>;
      }>(`/api/teams/${team.id}/members`),
  });
  const autosQ = useQuery({
    queryKey: ["automations", team.id],
    enabled: tab === "automations",
    queryFn: () =>
      apiFetch<{
        automations: Array<{
          id: string;
          name: string;
          trigger: string;
          enabled: boolean;
          runCount: number;
        }>;
      }>(`/api/teams/${team.id}/automations`),
  });
  const hooksQ = useQuery({
    queryKey: ["webhooks", team.id],
    enabled: tab === "automations",
    queryFn: () =>
      apiFetch<{
        webhooks: Array<{ id: string; url: string; format: string; enabled: boolean }>;
      }>(`/api/teams/${team.id}/webhooks`),
  });
  const keysQ = useQuery({
    queryKey: ["api-keys", team.id],
    enabled: tab === "integrations",
    queryFn: () =>
      apiFetch<{
        apiKeys: Array<{ id: string; name: string; prefix: string; role: string }>;
      }>(`/api/teams/${team.id}/api-keys`),
  });
  const connectedAppsQ = useQuery({
    queryKey: ["connected-apps"],
    enabled: tab === "integrations",
    queryFn: () =>
      apiFetch<{
        apps: Array<{
          id: string;
          appName: string;
          teamName: string;
          scopes: string[];
          lastUsedAt: string | null;
          createdAt: string;
        }>;
      }>("/api/account/connected-apps"),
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
      toast({ title: "Workflow status added", tone: "success" });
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
      toast({ title: "Label created", tone: "success" });
    },
  });

  const failedSection = [workflowQ, labelsQ, membersQ, autosQ, hooksQ, keysQ].find(
    (query) => query.isEnabled && query.isError,
  );
  const allTabs: Array<{ id: Tab; label: string; icon: ReactNode; admin?: boolean }> = [
    { id: "appearance", label: "Appearance", icon: <IconPalette size={13} /> },
    { id: "desktop", label: "App & backups", icon: <IconMonitor size={13} /> },
    { id: "workflow", label: "Workflow & Labels", icon: <IconSettings size={13} />, admin: true },
    { id: "members", label: "Members", icon: <IconUsers size={13} />, admin: true },
    { id: "automations", label: "Automations", icon: <IconBolt size={13} />, admin: true },
    { id: "import", label: "Import and export", icon: <IconDatabase size={13} />, admin: true },
    { id: "security", label: "Security & 2FA", icon: <IconShield size={13} /> },
    { id: "integrations", label: "Advanced integrations", icon: <IconKey size={13} />, admin: true },
  ];
  const tabs = allTabs.filter((item) => canAdminister || !item.admin);

  const themeChoices: Array<{ id: ThemeMode; label: string; desc: string; icon: ReactNode }> = [
    { id: "light", label: "Light", desc: "Warm white", icon: <IconSun size={16} /> },
    { id: "dark", label: "Dark", desc: "Soft charcoal", icon: <IconMoon size={16} /> },
    { id: "system", label: "System", desc: "Match device", icon: <IconMonitor size={16} /> },
  ];

  return (
    <div className="flex h-full flex-col">
      <PageHeader icon={<IconSettings size={15} />} title="Settings" />

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
        {/* Side Tab Rail */}
        <nav
          aria-label="Settings sections"
          className="verk-scroll-thin flex shrink-0 gap-1 overflow-x-auto border-b border-separator bg-surface/50 p-2 lg:w-52 lg:flex-col lg:border-r lg:border-b-0 lg:p-3"
        >
          {tabs.map((t) => {
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                className={`flex shrink-0 items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[12px] transition-colors lg:w-full ${
                  active
                    ? "bg-default font-medium text-foreground border border-transparent"
                    : "border border-transparent text-muted hover:bg-default/60 hover:text-foreground"
                }`}
                aria-current={active ? "page" : undefined}
                onClick={() => setSearchParams({ tab: t.id })}
                type="button"
              >
                <span className={active ? "text-accent" : "text-muted"}>{t.icon}</span>
                <span>{t.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Active Panel */}
        <div className="verk-scroll-thin flex-1 overflow-y-auto p-5 md:p-6">
          <div className="settings-content">
            {failedSection && <LoadError query={failedSection} />}
            {tab === "appearance" && (
              <>
                <section className="rounded-lg border border-separator bg-background p-5">
                  <h2 className="text-[14px] font-semibold text-foreground">Theme</h2>
                  <p className="mt-0.5 text-[12px] text-muted">
                    Choose how Verk looks on this device.
                  </p>
                  <div className="mt-4 grid gap-2.5 sm:grid-cols-3">
                    {themeChoices.map((choice) => {
                      const active = prefs.theme === choice.id;
                      return (
                        <button
                          key={choice.id}
                          aria-pressed={active}
                          className={`flex flex-col items-start rounded-xl border p-3.5 text-left transition-all ${
                            active
                              ? "border-accent bg-accent-soft/45 ring-1 ring-accent/25"
                              : "border-separator bg-surface/50 hover:border-foreground/20 hover:bg-overlay"
                          }`}
                          onClick={() => update({ theme: choice.id })}
                          type="button"
                        >
                          <div
                            className="theme-preview"
                            aria-hidden="true"
                            data-preview={choice.id}
                          >
                            <div />
                            <div>
                              <i />
                              <i />
                              <i />
                            </div>
                          </div>
                          <div className="flex w-full items-center justify-between">
                            <span className={active ? "text-accent" : "text-muted"}>
                              {choice.icon}
                            </span>
                            {active && <IconCheck className="text-accent" size={14} />}
                          </div>
                          <div className="mt-2.5 text-[13px] font-semibold text-foreground">
                            {choice.label}
                          </div>
                          <div className="text-[11px] text-muted">{choice.desc}</div>
                        </button>
                      );
                    })}
                  </div>
                </section>

                <section className="rounded-lg border border-separator bg-background p-5">
                  <h2 className="text-[14px] font-semibold text-foreground">Accent Color</h2>
                  <p className="mt-0.5 text-[12px] text-muted">
                    Used for primary actions, links and selected items.
                  </p>
                  <div className="mt-4 flex flex-wrap gap-2">
                    {ACCENT_OPTIONS.map((opt) => {
                      const active = prefs.accent === opt.id;
                      return (
                        <button
                          key={opt.id}
                          aria-pressed={active}
                          className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-[12px] font-medium transition-all ${
                            active
                              ? "border-accent bg-accent-soft text-accent-soft-foreground"
                              : "border-separator bg-surface/60 text-foreground hover:bg-default"
                          }`}
                          onClick={() => update({ accent: opt.id })}
                          type="button"
                        >
                          <span
                            aria-hidden="true"
                            data-accent={opt.id}
                            className="accent-swatch size-3 rounded-full bg-accent ring-1 ring-foreground/15"
                          />
                          <span>{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </section>

                <section className="space-y-4 rounded-lg border border-separator bg-background p-5">
                  <h2 className="text-[14px] font-semibold text-foreground">
                    Display & Accessibility
                  </h2>
                  <Switch
                    checked={prefs.density === "compact"}
                    description="Fit more items on screen with smaller rows and controls."
                    id="pref-compact"
                    label="Compact density"
                    onChange={(next) => update({ density: next ? "compact" : "comfortable" })}
                  />
                  <div className="border-t border-separator/70 pt-4">
                    <Switch
                      checked={prefs.contrast === "high"}
                      description="Increase contrast for secondary text and dividers."
                      id="pref-contrast"
                      label="High contrast"
                      onChange={(next) => update({ contrast: next ? "high" : "normal" })}
                    />
                  </div>
                </section>
              </>
            )}

            {tab === "integrations" && (
              <>
                <section className="rounded-lg border border-separator bg-background p-5">
                  <h2 className="text-[14px] font-semibold text-foreground">
                    MCP OAuth 2.1 (No API key required)
                  </h2>
                  <p className="mt-0.5 text-[12px] text-muted">
                    Connect AI agents and editors using OAuth 2.1 + PKCE. Click Authenticate in your
                    IDE to jump straight to Verk and approve access — zero manual API keys stored on
                    disk.
                  </p>
                  <div className="mt-3 flex items-center justify-between gap-2 rounded-md border border-separator bg-surface px-3 py-2 font-mono text-[12px] text-foreground">
                    <span className="truncate">{`${window.location.origin}/api/mcp`}</span>
                    <CopyButton label="Copy MCP URL" value={`${window.location.origin}/api/mcp`} />
                  </div>
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {["cursor", "claude", "codex", "vscode", "windsurf"].map((c) => (
                      <Button
                        key={`oauth-${c}`}
                        onClick={async () => {
                          try {
                            const path = await invokeTauri<string>("setup_mcp_client", {
                              client: c,
                            });
                            setMcpStatus(
                              path
                                ? `Configured ${c} for OAuth at ${path}. Click Connect/Login in ${c} to approve.`
                                : "Open Verk on your desktop to write the client config automatically.",
                            );
                          } catch (error) {
                            reportError(error);
                          }
                        }}
                        size="xs"
                        variant="primary"
                      >
                        Connect {c} (OAuth)
                      </Button>
                    ))}
                  </div>
                  {mcpStatus && (
                    <p className="mt-2 font-mono text-[12px] text-success">{mcpStatus}</p>
                  )}

                  <div className="mt-5 border-t border-separator/70 pt-4">
                    <h3 className="text-[13px] font-semibold text-foreground">
                      Connected AI agents & apps
                    </h3>
                    <div className="mt-2 space-y-1.5">
                      {(connectedAppsQ.data?.apps ?? []).length === 0 ? (
                        <p className="text-[12px] text-muted">
                          No OAuth apps connected yet. When an IDE or agent authenticates, it will
                          appear here for one-click revocation.
                        </p>
                      ) : (
                        (connectedAppsQ.data?.apps ?? []).map((app) => (
                          <div
                            key={app.id}
                            className="flex items-center justify-between gap-2 rounded-lg border border-separator bg-surface/60 px-3 py-2 text-[12px]"
                          >
                            <div className="min-w-0">
                              <div className="truncate font-medium text-foreground">
                                {app.appName}
                              </div>
                              <div className="text-[11px] text-muted">
                                {app.teamName} · {app.scopes.join(", ")}
                              </div>
                            </div>
                            <Button
                              onClick={async () => {
                                try {
                                  await apiFetch(
                                    `/api/account/connected-apps/${encodeURIComponent(app.id)}`,
                                    { method: "DELETE" },
                                  );
                                  void qc.invalidateQueries({ queryKey: ["connected-apps"] });
                                  toast({ title: "Access revoked", tone: "success" });
                                } catch (error) {
                                  reportError(error);
                                }
                              }}
                              size="xs"
                              variant="secondary"
                            >
                              Revoke
                            </Button>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </section>

                <section className="rounded-lg border border-separator bg-background p-5">
                  <h2 className="text-[14px] font-semibold text-foreground">
                    Manual API keys (optional fallback)
                  </h2>
                  <p className="mt-0.5 text-[12px] text-muted">
                    Use API keys only for headless scripts or CLI automation that cannot open an
                    OAuth approval window.
                  </p>
                  <div className="mt-4 flex gap-2">
                    <input
                      aria-label="API key name"
                      className="h-8 flex-1 rounded-md border border-separator bg-field-background px-3 text-[12px] focus:border-accent focus:outline-none"
                      onChange={(e) => setKeyName(e.target.value)}
                      value={keyName}
                    />
                    <Button
                      onClick={async () => {
                        try {
                          const res = await apiFetch<{ key: string }>(
                            `/api/teams/${team.id}/api-keys`,
                            {
                              method: "POST",
                              body: JSON.stringify({ name: keyName, role: "MEMBER" }),
                            },
                          );
                          setMcpStatus(null);
                          setCreatedKey(res.key);
                          void qc.invalidateQueries({ queryKey: ["api-keys", team.id] });
                          toast({ title: "API key created", tone: "success" });
                        } catch (error) {
                          reportError(error);
                        }
                      }}
                      size="md"
                      variant="primary"
                    >
                      <IconPlus size={12} />
                      Create key
                    </Button>
                  </div>

                  {createdKey && (
                    <div className="mt-4 rounded-xl border border-accent/25 bg-accent-soft p-3.5 text-[12px]">
                      <div className="font-medium text-accent-soft-foreground">
                        Copy your key now and keep it somewhere safe.
                      </div>
                      <div className="mt-1.5 flex items-center justify-between gap-2 rounded-md border border-accent/20 bg-overlay px-3 py-2 font-mono text-[12px] text-foreground">
                        <span aria-label="Hidden key">••••••••••••</span>
                        <CopyButton label="Copy key" value={createdKey} />
                      </div>
                      <div className="mt-3 flex flex-wrap gap-1.5">
                        {["cursor", "claude", "codex", "vscode", "windsurf"].map((c) => (
                          <Button
                            key={c}
                            onClick={async () => {
                              try {
                                const path = await invokeTauri<string>("setup_mcp_client", {
                                  client: c,
                                  apiKey: createdKey,
                                });
                                setMcpStatus(
                                  path
                                    ? `Connected ${c}.`
                                    : "Open Verk on your desktop to finish setup.",
                                );
                              } catch (error) {
                                reportError(error);
                              }
                            }}
                            size="xs"
                            variant="secondary"
                          >
                            Configure {c}
                          </Button>
                        ))}
                      </div>
                    </div>
                  )}
                  {mcpStatus && (
                    <p className="mt-2 font-mono text-[12px] text-success">{mcpStatus}</p>
                  )}

                  <div className="mt-4 space-y-1.5">
                    {(keysQ.data?.apiKeys ?? []).map((k) => (
                      <div
                        key={k.id}
                        className="flex items-center justify-between rounded-lg border border-separator bg-surface/60 px-3 py-2 text-[12px]"
                      >
                        <div className="flex items-center gap-2">
                          <IconKey className="text-muted" size={12} />
                          <span className="font-medium text-foreground">{k.name}</span>
                          <span className="font-mono text-muted">({k.prefix}…)</span>
                        </div>
                        <Badge mono tone="neutral">
                          {k.role}
                        </Badge>
                      </div>
                    ))}
                  </div>
                </section>
              </>
            )}
            {tab === "desktop" && (
              <>
                {desktopStatus && (
                  <section className="space-y-4 rounded-lg border border-separator bg-background p-5">
                    <div>
                      <h2 className="text-[14px] font-semibold text-foreground">
                        Desktop preferences
                      </h2>
                    </div>
                    <Switch
                      checked={desktopStatus.runInBackground}
                      id="desk-bg"
                      label="Keep running in system tray on window close"
                      onChange={async (val) => {
                        try {
                          await invokeTauri("set_background_mode", { enabled: val });
                          setDesktopStatus({ ...desktopStatus, runInBackground: val });
                        } catch (error) {
                          reportError(error);
                        }
                      }}
                    />
                    <Switch
                      checked={desktopStatus.autostartEnabled}
                      id="desk-auto"
                      label="Start Verk automatically at login"
                      onChange={async (val) => {
                        try {
                          await invokeTauri("set_autostart", { enabled: val });
                          setDesktopStatus({ ...desktopStatus, autostartEnabled: val });
                        } catch (error) {
                          reportError(error);
                        }
                      }}
                    />
                    <div className="border-t border-separator/70 pt-4">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <h3 className="text-[13px] font-semibold text-foreground">App updates</h3>
                          <p className="mt-0.5 text-[12px] text-muted">
                            Installed version {desktopStatus.version}. Updates are never downloaded
                            or installed without your approval.
                          </p>
                        </div>
                        <Button
                          disabled={[
                            "checking",
                            "backing-up",
                            "downloading",
                            "installing",
                          ].includes(updateState)}
                          onClick={async () => {
                            try {
                              setUpdateState("checking");
                              setDownloadedBytes(0);
                              setDownloadBytesTotal(null);
                              if (availableUpdate) await availableUpdate.close();
                              const candidate = await check({ timeout: 15_000 });
                              setAvailableUpdate(candidate);
                              setUpdateState(candidate ? "available" : "current");
                            } catch (error) {
                              setUpdateState("idle");
                              reportError(error);
                            }
                          }}
                          size="sm"
                          variant="secondary"
                        >
                          {updateState === "checking" ? "Checking…" : "Check for updates"}
                        </Button>
                      </div>

                      {updateState === "current" && (
                        <p className="mt-3 text-[12px] text-success">
                          You’re running the latest available version.
                        </p>
                      )}

                      {availableUpdate && (
                        <div className="mt-3 rounded-lg border border-separator bg-surface/60 p-3.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <div className="text-[12px] font-semibold text-foreground">
                                Version {availableUpdate.version}
                              </div>
                              <div className="text-[11px] text-muted">
                                Replaces {availableUpdate.currentVersion}
                                {availableUpdate.date
                                  ? ` · ${new Date(availableUpdate.date).toLocaleDateString()}`
                                  : ""}
                              </div>
                            </div>
                            {updateState === "available" && (
                              <Button
                                onClick={async () => {
                                  try {
                                    setUpdateState("backing-up");
                                    const backup = await invokeTauri("trigger_local_backup", { preUpgrade: true });
                                    if (!backup) throw new Error("Desktop backup unavailable. Update stopped.");
                                    setUpdateState("downloading");
                                    await availableUpdate.download((event: DownloadEvent) => {
                                      if (event.event === "Started") {
                                        setDownloadedBytes(0);
                                        setDownloadBytesTotal(event.data.contentLength ?? null);
                                      } else if (event.event === "Progress") {
                                        setDownloadedBytes(
                                          (bytes) => bytes + event.data.chunkLength,
                                        );
                                      } else {
                                        setUpdateState("downloaded");
                                      }
                                    });
                                  } catch (error) {
                                    setUpdateState("available");
                                    reportError(error);
                                  }
                                }}
                                size="sm"
                                variant="primary"
                              >
                                Back up and download
                              </Button>
                            )}
                            {updateState === "downloaded" && (
                              <Button
                                onClick={async () => {
                                  try {
                                    setUpdateState("installing");
                                    await availableUpdate.install();
                                    setUpdateState("installed");
                                  } catch (error) {
                                    setUpdateState("downloaded");
                                    reportError(error);
                                  }
                                }}
                                size="sm"
                                variant="primary"
                              >
                                Install update
                              </Button>
                            )}
                          </div>
                          {availableUpdate.body && (
                            <p className="mt-2 whitespace-pre-wrap text-[12px] text-muted">
                              {availableUpdate.body}
                            </p>
                          )}
                          {updateState === "backing-up" && (
                            <p className="mt-2 text-[12px] text-muted">
                              Creating a verified local backup before download…
                            </p>
                          )}
                          {updateState === "downloading" && (
                            <p className="mt-2 text-[12px] text-muted">
                              Downloaded {Math.ceil(downloadedBytes / 1024).toLocaleString()} KB
                              {downloadBytesTotal
                                ? ` of ${Math.ceil(downloadBytesTotal / 1024).toLocaleString()} KB`
                                : ""}
                            </p>
                          )}
                          {updateState === "installing" && (
                            <p className="mt-2 text-[12px] text-muted">
                              Installing the verified update…
                            </p>
                          )}
                          {updateState === "installed" && (
                            <p className="mt-2 text-[12px] text-success">
                              Update installed. Restart Verk to use the new version.
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  </section>
                )}

                <section className="rounded-lg border border-separator bg-background p-5">
                  <h2 className="text-[14px] font-semibold text-foreground">Backups & support</h2>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {desktopStatus ? (
                      <>
                        <Button
                          disabled={backupBusy}
                          onClick={async () => {
                            setBackupBusy(true);
                            setBackupMsg(null);
                            try {
                              const result = await invokeTauri<{ bytes: number }>("trigger_local_backup", { preUpgrade: false });
                              if (!result) throw new Error("Desktop backup unavailable.");
                              setBackupMsg(`Backup verified on this device · ${Math.ceil(result.bytes / 1024).toLocaleString()} KB`);
                            } catch (error) {
                              reportError(error);
                            } finally {
                              setBackupBusy(false);
                            }
                          }}
                          size="md"
                          variant="primary"
                        >
                          <IconDatabase size={13} />
                          Create backup
                        </Button>
                        <Button
                          disabled={backupBusy}
                          onClick={async () => {
                            if (!window.confirm("Restore the last pre-upgrade database on restart? Changes made since that backup will only be available in a safety copy.")) return;
                            setBackupBusy(true);
                            setBackupMsg(null);
                            try {
                              const message = await invokeTauri<string>("rollback_last_upgrade");
                              if (!message) throw new Error("Desktop rollback unavailable.");
                              setBackupMsg("Rollback verified. Restart Verk to restore the database.");
                            } catch (error) {
                              reportError(error);
                            } finally {
                              setBackupBusy(false);
                            }
                          }}
                          size="md"
                          variant="secondary"
                        >
                          Restore pre-upgrade backup
                        </Button>
                      </>
                    ) : (
                      <p className="text-[12px] text-muted">Open the desktop app to back up or restore this device.</p>
                    )}
                    <a
                      className="inline-flex h-8 items-center gap-1.5 rounded-md border border-separator bg-surface px-3 text-[12px] font-medium text-foreground transition-colors hover:bg-default"
                      href={`/api/teams/${team.id}/diagnostics/bundle`}
                    >
                      <IconDownload size={13} />
                      Download support report
                    </a>
                  </div>
                  {backupMsg && (
                    <p role="status" className="mt-2 font-mono text-[12px] text-success">{backupMsg}</p>
                  )}
                </section>
              </>
            )}

            {tab === "workflow" && (
              <div className="responsive-grid grid gap-4 md:grid-cols-2">
                <section className="rounded-lg border border-separator bg-background p-5">
                  <h2 className="text-[14px] font-semibold text-foreground">Workflow Statuses</h2>
                  <form
                    className="mt-3 flex gap-1.5"
                    onSubmit={(e: FormEvent) => {
                      e.preventDefault();
                      if (statusName.trim()) addStatusMut.mutate();
                    }}
                  >
                    <input
                      className="h-8 flex-1 rounded-md border border-separator bg-field-background px-2.5 text-[12px] placeholder:text-muted focus:border-accent focus:outline-none"
                      onChange={(e) => setStatusName(e.target.value)}
                      placeholder="e.g. QA Review…"
                      aria-label="Status name"
                      value={statusName}
                    />
                    <select
                      className="h-8 rounded-md border border-separator bg-field-background px-2 text-[12px]"
                      onChange={(e) => setStatusType(e.target.value)}
                      aria-label="Workflow category"
                      value={statusType}
                    >
                      <option value="backlog">backlog</option>
                      <option value="unstarted">unstarted</option>
                      <option value="started">started</option>
                      <option value="completed">completed</option>
                      <option value="canceled">canceled</option>
                    </select>
                    <Button size="md" type="submit" variant="primary">
                      Add
                    </Button>
                  </form>
                  <div className="mt-3 space-y-1.5">
                    {(workflowQ.data?.statuses ?? []).map((s) => (
                      <div
                        key={s.id}
                        className="flex items-center justify-between rounded-lg border border-separator bg-surface/60 px-3 py-2 text-[12px]"
                      >
                        <span className="flex items-center gap-2 font-medium text-foreground">
                          <StatusIcon size={13} status={s.type} />
                          {s.name}
                        </span>
                        <Badge mono tone="neutral">
                          {s.type}
                        </Badge>
                      </div>
                    ))}
                  </div>
                </section>

                <section className="rounded-lg border border-separator bg-background p-5">
                  <h2 className="text-[14px] font-semibold text-foreground">Labels</h2>
                  <form
                    className="mt-3 flex gap-1.5"
                    onSubmit={(e: FormEvent) => {
                      e.preventDefault();
                      if (labelName.trim()) addLabelMut.mutate();
                    }}
                  >
                    <input
                      className="h-8 flex-1 rounded-md border border-separator bg-field-background px-2.5 text-[12px] placeholder:text-muted focus:border-accent focus:outline-none"
                      onChange={(e) => setLabelName(e.target.value)}
                      placeholder="New label name…"
                      aria-label="Label name"
                      value={labelName}
                    />
                    <Button size="md" type="submit" variant="primary">
                      Add
                    </Button>
                  </form>
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {(labelsQ.data?.labels ?? []).map((l) => (
                      <Badge key={l.id} dot tone="neutral">
                        {l.name}
                      </Badge>
                    ))}
                  </div>
                </section>
              </div>
            )}

            {tab === "members" && (
              <section className="rounded-lg border border-separator bg-background p-5">
                <h2 className="text-[14px] font-semibold text-foreground">
                  Team Members & Invites
                </h2>
                <form
                  className="mt-3 flex flex-wrap gap-2"
                  onSubmit={async (e) => {
                    try {
                      e.preventDefault();
                      const res = await apiFetch<{ token: string }>(
                        `/api/teams/${team.id}/invites`,
                        {
                          method: "POST",
                          body: JSON.stringify({ email: inviteEmail, role: inviteRole }),
                        },
                      );
                      setInviteToken(res.token);
                      setInviteEmail("");
                      toast({ title: "Invitation created", tone: "success" });
                    } catch (error) {
                      reportError(error);
                    }
                  }}
                >
                  <input
                    className="h-8 flex-1 rounded-md border border-separator bg-field-background px-3 text-[12px] placeholder:text-muted focus:border-accent focus:outline-none"
                    onChange={(e) => setInviteEmail(e.target.value)}
                    placeholder="teammate@company.com"
                    required
                    type="email"
                    aria-label="Email address"
                    value={inviteEmail}
                  />
                  <select
                    className="h-8 rounded-md border border-separator bg-field-background px-2 text-[12px]"
                    onChange={(e) => setInviteRole(e.target.value)}
                    aria-label="Invitation role"
                    value={inviteRole}
                  >
                    <option value="ADMIN">Admin</option>
                    <option value="MEMBER">Member</option>
                    <option value="GUEST">Guest</option>
                  </select>
                  <Button size="md" type="submit" variant="primary">
                    Invite
                  </Button>
                </form>

                {inviteToken && (
                  <div className="mt-3 flex items-center justify-between gap-2 rounded-lg border border-accent/25 bg-accent-soft px-3 py-2 font-mono text-[11px] text-accent-soft-foreground">
                    <span className="truncate">Invitation ready</span>
                    <CopyButton label="Copy invitation code" value={inviteToken} />
                  </div>
                )}

                <div className="mt-4 space-y-1.5">
                  {(membersQ.data?.members ?? []).map((m) => (
                    <div
                      key={m.id}
                      className="flex items-center justify-between rounded-lg border border-separator bg-surface/60 px-3 py-2 text-[12px]"
                    >
                      <div className="flex items-center gap-2.5">
                        <Avatar name={m.name || m.email} size="sm" />
                        <div>
                          <div className="font-medium text-foreground">{m.name || m.email}</div>
                          <div className="text-[11px] text-muted">{m.email}</div>
                        </div>
                      </div>
                      <Badge mono tone="neutral">
                        {m.role}
                      </Badge>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {tab === "automations" && (
              <>
                <section className="rounded-lg border border-separator bg-background p-5">
                  <h2 className="text-[14px] font-semibold text-foreground">Automations</h2>
                  <form
                    className="mt-3 flex flex-wrap gap-2"
                    onSubmit={async (e) => {
                      try {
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
                        toast({ title: "Automation rule added", tone: "success" });
                      } catch (error) {
                        reportError(error);
                      }
                    }}
                  >
                    <input
                      className="h-8 flex-1 rounded-md border border-separator bg-field-background px-3 text-[12px] placeholder:text-muted focus:border-accent focus:outline-none"
                      onChange={(e) => setAutoName(e.target.value)}
                      placeholder="Automation rule name…"
                      required
                      aria-label="Automation name"
                      value={autoName}
                    />
                    <select
                      className="h-8 rounded-md border border-separator bg-field-background px-2 text-[12px]"
                      onChange={(e) => setAutoTrigger(e.target.value)}
                      aria-label="Trigger"
                      value={autoTrigger}
                    >
                      <option value="issue_created">On issue created</option>
                      <option value="status_changed">On status changed</option>
                      <option value="comment_created">On comment created</option>
                    </select>
                    <Button size="md" type="submit" variant="primary">
                      Add rule
                    </Button>
                  </form>
                  <div className="mt-3 space-y-1.5">
                    {(autosQ.data?.automations ?? []).map((a) => (
                      <div
                        key={a.id}
                        className="flex items-center justify-between rounded-lg border border-separator bg-surface/60 px-3 py-2 text-[12px]"
                      >
                        <div>
                          <span className="font-medium text-foreground">{a.name}</span>{" "}
                          <span className="font-mono text-[11px] text-muted">
                            · {a.trigger.replaceAll("_", " ")} · {a.runCount} runs
                          </span>
                        </div>
                        <Badge dot mono tone={a.enabled ? "success" : "neutral"}>
                          {a.enabled ? "ON" : "OFF"}
                        </Badge>
                      </div>
                    ))}
                  </div>
                </section>

                <section className="rounded-lg border border-separator bg-background p-5">
                  <h2 className="text-[14px] font-semibold text-foreground">Outbound Webhooks</h2>
                  <p className="mt-0.5 text-[12px] text-muted">
                    Notify connected apps when issues change.
                  </p>
                  <form
                    className="mt-3 flex flex-wrap gap-2"
                    onSubmit={async (e) => {
                      try {
                        e.preventDefault();
                        await apiFetch(`/api/teams/${team.id}/webhooks`, {
                          method: "POST",
                          body: JSON.stringify({ url: hookUrl, format: hookFormat }),
                        });
                        setHookUrl("");
                        void qc.invalidateQueries({ queryKey: ["webhooks", team.id] });
                        toast({ title: "Webhook created", tone: "success" });
                      } catch (error) {
                        reportError(error);
                      }
                    }}
                  >
                    <input
                      className="h-8 flex-1 rounded-md border border-separator bg-field-background px-3 font-mono text-[12px] placeholder:text-muted focus:border-accent focus:outline-none"
                      onChange={(e) => setHookUrl(e.target.value)}
                      placeholder="https://hooks.example.com/verk"
                      required
                      type="url"
                      aria-label="Webhook URL"
                      value={hookUrl}
                    />
                    <select
                      className="h-8 rounded-md border border-separator bg-field-background px-2 text-[12px]"
                      onChange={(e) => setHookFormat(e.target.value)}
                      aria-label="Webhook format"
                      value={hookFormat}
                    >
                      <option value="verk">Verk format</option>
                      <option value="linear">Linear format</option>
                    </select>
                    <Button size="md" type="submit" variant="primary">
                      Create
                    </Button>
                  </form>
                  <div className="mt-3 space-y-1.5">
                    {(hooksQ.data?.webhooks ?? []).map((w) => (
                      <div
                        key={w.id}
                        className="flex items-center justify-between gap-2 rounded-lg border border-separator bg-surface/60 px-3 py-2 font-mono text-[12px]"
                      >
                        <span className="truncate text-foreground">{hookHost(w.url)}</span>
                        <Badge mono tone="neutral">
                          {w.format}
                        </Badge>
                      </div>
                    ))}
                  </div>
                </section>
              </>
            )}

            {tab === "import" && <DataTransfer key={team.id} teamId={team.id} />}

            {tab === "security" && (
              <section className="rounded-lg border border-separator bg-background p-5">
                <h2 className="text-[14px] font-semibold text-foreground">
                  Two-Factor Authentication (TOTP)
                </h2>
                <p className="mt-0.5 text-[12px] text-muted">
                  Use an authenticator app to protect your account when signing in.
                </p>
                <div className="mt-4 flex flex-wrap gap-2">
                  <Button
                    onClick={async () => {
                      try {
                        const res = await apiFetch<{ secret: string; otpauthUrl: string }>(
                          "/api/account/two-factor/begin",
                          { method: "POST" },
                        );
                        setTwoFaSecret(res);
                      } catch (error) {
                        reportError(error);
                      }
                    }}
                    size="md"
                    variant="primary"
                  >
                    <IconShield size={13} />
                    Begin 2FA setup
                  </Button>
                  <Button
                    onClick={async () => {
                      try {
                        await apiFetch("/api/account/two-factor/disable", {
                          method: "POST",
                        });
                        setTwoFaSecret(null);
                        setRecoveryCodes(null);
                        toast({ title: "2FA disabled", tone: "default" });
                      } catch (error) {
                        reportError(error);
                      }
                    }}
                    size="md"
                    variant="danger"
                  >
                    Disable 2FA
                  </Button>
                </div>

                {twoFaSecret && (
                  <div className="mt-4 space-y-3 rounded-xl border border-separator bg-surface/60 p-4 text-[12px]">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <details>
                          <summary>Show setup key</summary>
                          <code className="break-all font-mono">{twoFaSecret.secret}</code>
                        </details>
                      </div>
                      <CopyButton label="Copy" value={twoFaSecret.secret} />
                    </div>
                    <div className="flex gap-2">
                      <input
                        className="h-8 w-40 rounded-md border border-separator bg-field-background px-2.5 font-mono text-[12px] focus:border-accent focus:outline-none"
                        onChange={(e) => setTwoFaCode(e.target.value)}
                        placeholder="6-digit code"
                        aria-label="Authenticator code"
                        value={twoFaCode}
                      />
                      <Button
                        onClick={async () => {
                          try {
                            const res = await apiFetch<{ recoveryCodes: string[] }>(
                              "/api/account/two-factor/confirm",
                              {
                                method: "POST",
                                body: JSON.stringify({ code: twoFaCode }),
                              },
                            );
                            setRecoveryCodes(res.recoveryCodes);
                            toast({ title: "2FA enabled", tone: "success" });
                          } catch (error) {
                            reportError(error);
                          }
                        }}
                        size="md"
                        variant="primary"
                      >
                        Confirm
                      </Button>
                    </div>
                  </div>
                )}

                {recoveryCodes && (
                  <div className="mt-4 rounded-xl border border-accent/25 bg-accent-soft p-4">
                    <div className="flex items-center justify-between">
                      <span className="text-[12px] font-semibold text-accent-soft-foreground">
                        Recovery codes (store safely)
                      </span>
                      <CopyButton label="Copy all" value={recoveryCodes.join("\n")} />
                    </div>
                    <details>
                      <summary>Show recovery codes</summary>
                      <div className="mt-2 grid grid-cols-2 gap-1.5 font-mono text-[12px] text-foreground">
                        {recoveryCodes.map((code) => (
                          <div
                            key={code}
                            className="rounded-md border border-accent/20 bg-overlay px-2.5 py-1 text-center"
                          >
                            {code}
                          </div>
                        ))}
                      </div>
                    </details>
                  </div>
                )}
              </section>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}