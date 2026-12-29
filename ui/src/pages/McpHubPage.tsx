import { DeviceBoard } from "../components/DeviceBoard";
import { RepositoryPanel } from "../components/NativeLaunch";
import { useMemo, useState } from "react";
import { Link, useOutletContext } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, invokeTauri, type Team } from "../lib/api";
import {
  IconAgents,
  IconBolt,
  IconCheck,
  IconDocs,
  IconDownload,
  IconExternal,
  IconLink,
  IconRefresh,
  IconSearch,
  IconShield,
} from "../components/Icons";
import { useReportError, useToast } from "../components/Toast";
import { Badge, Button, CopyButton, formatRelativeTime, PageHeader } from "../components/UI";

interface ConnectedApp {
  id: string;
  appName: string;
  teamName: string;
  teamSlug: string;
  scopes: string[];
  lastUsedAt: string | null;
  expiresAt: string | null;
  createdAt: string;
}

interface McpTool {
  name: string;
  description?: string;
  annotations?: {
    readOnlyHint?: boolean;
    destructiveHint?: boolean;
  };
}

interface AgentClientCard {
  id: string;
  name: string;
  tagline: string;
  configPath: string;
  skillTarget?: string;
}

const AGENT_CLIENTS: AgentClientCard[] = [
  {
    id: "cursor",
    name: "Cursor",
    tagline: "Zero-key OAuth 2.1 MCP server for Cursor Agent & Composer",
    configPath: "~/.cursor/mcp.json",
    skillTarget: "cursor",
  },
  {
    id: "claude",
    name: "Claude Desktop",
    tagline: "Native Streamable HTTP MCP connection with browser approval",
    configPath: "~/.claude/mcp.json",
    skillTarget: "claude",
  },
  {
    id: "claude-code",
    name: "Claude Code",
    tagline: "Terminal coding agent with PKCE OAuth and issue claim workflow",
    configPath: "~/.claude.json",
    skillTarget: "claude",
  },
  {
    id: "codex",
    name: "Codex",
    tagline: "OpenAI Codex CLI & IDE agent with automatic OAuth discovery",
    configPath: "~/.codex/config.toml",
    skillTarget: "codex",
  },
  {
    id: "vscode",
    name: "VS Code",
    tagline: "Copilot & MCP host integration via ~/.vscode/mcp.json",
    configPath: "~/.vscode/mcp.json",
  },
  {
    id: "windsurf",
    name: "Windsurf",
    tagline: "Cascade AI agent connected directly to local Verk MCP",
    configPath: "~/.codeium/windsurf/mcp_config.json",
  },
  {
    id: "postqode",
    name: "PostQode",
    tagline: "PostQode coding agent with native MCP + Verk skill support",
    configPath: "~/.postqode/mcp.json",
    skillTarget: "postqode",
  },
];

const SKILL_TARGETS = [
  { id: "cursor", label: "Cursor", path: "~/.cursor/skills/verk" },
  { id: "claude", label: "Claude / Claude Code", path: "~/.claude/skills/verk" },
  { id: "codex", label: "Codex", path: "~/.codex/skills/verk" },
  { id: "postqode", label: "PostQode", path: "~/.postqode/skills/verk" },
  { id: "agents", label: "Shared (.agents)", path: "~/.agents/skills/verk" },
];

type McpProfile = "full" | "readonly" | "linear";

export function McpHubPage() {
  const { team } = useOutletContext<{ team: Team }>();
  const qc = useQueryClient();
  const { toast } = useToast();
  const reportError = useReportError();

  const [repositoryClient, setRepositoryClient] = useState("codex");
  const [profile, setProfile] = useState<McpProfile>("full");
  const [toolFilter, setToolFilter] = useState("");
  const [probeState, setProbeState] = useState<{
    ok: boolean;
    toolCount: number;
    latencyMs: number;
  } | null>(null);
  const [device, setDevice] = useState(false);
  const [probing, setProbing] = useState(false);
  const [installNotes, setInstallNotes] = useState<Record<string, string>>({});
  const [skillNote, setSkillNote] = useState<string | null>(null);

  const origin = window.location.origin;
  const teamPath = `/api/mcp/teams/${team.id}`;
  const mcpUrl = origin + teamPath;
  const mcpReadonlyUrl = `${mcpUrl}?tools=readonly`;
  const mcpLinearUrl = `${mcpUrl}?tools=linear`;

  const mcpSnippet = useMemo(
    () =>
      JSON.stringify(
        {
          mcpServers: {
            verk: {
              url: mcpUrl,
            },
          },
        },
        null,
        2,
      ),
    [mcpUrl],
  );

  const connectedAppsQ = useQuery({
    queryKey: ["connected-apps"],
    refetchInterval: 30000,
    queryFn: () => apiFetch<{ apps: ConnectedApp[] }>("/api/account/connected-apps"),
  });

  const lastUsed = connectedAppsQ.data?.apps.filter(a=>a.teamSlug===team.slug && a.lastUsedAt)
    .sort((a,b)=>Date.parse(b.lastUsedAt!)-Date.parse(a.lastUsedAt!))[0];
  const toolsEndpoint = profile === "full" ? teamPath : `${teamPath}?tools=${profile}`;

  const toolsQ = useQuery({
    queryKey: ["mcp-tools-catalog", toolsEndpoint],
    queryFn: async () => {
      const res = await apiFetch<{ result?: { tools?: McpTool[] } }>(toolsEndpoint, {
        method: "POST",
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      });
      return res.result?.tools ?? [];
    },
  });

  const filteredTools = useMemo(() => {
    const q = toolFilter.trim().toLowerCase();
    const list = toolsQ.data ?? [];
    if (!q) return list;
    return list.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        (t.description ?? "").toLowerCase().includes(q),
    );
  }, [toolsQ.data, toolFilter]);

  const runSelfTest = async () => {
    setProbing(true);
    const start = performance.now();
    try {
      const res = await apiFetch<{ result?: { tools?: McpTool[] } }>(toolsEndpoint, {
        method: "POST",
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      });
      const tools = res.result?.tools ?? [];
      const identity = await apiFetch<{result?: {structuredContent?: {teamId: string}}}>(toolsEndpoint, {
        method: "POST",
        body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: {name: "whoami", arguments: {}} }),
      });
      if (!tools.length || identity.result?.structuredContent?.teamId !== team.id) throw Error("Verk could not verify MCP access to this team.");
      setProbeState({
        ok: tools.length > 0,
        toolCount: tools.length,
        latencyMs: Math.max(1, Math.round(performance.now() - start)),
      });
      toast({
        title: "MCP server healthy",
        description: `${tools.length} tools ready over local Streamable HTTP`,
        tone: "success",
      });
    } catch (err) {
      setProbeState({ok: false, toolCount: 0, latencyMs: Math.round(performance.now() - start)});
      reportError(err);
    } finally {
      setProbing(false);
    }
  };

  const connectClient = async (client: AgentClientCard) => {
    try {
      const path = await invokeTauri<string>("setup_mcp_client", { client: client.id, teamId: team.id });
      if (path) {
        setInstallNotes((prev) => ({
          ...prev,
          [client.id]: `Configured ${path}. Open ${client.name} and click Connect / Login to approve in Verk.`,
        }));
        toast({
          title: `${client.name} configured`,
          description: "Zero-key OAuth 2.1 MCP entry saved.",
          tone: "success",
        });
      } else {
        setInstallNotes((prev) => ({
          ...prev,
          [client.id]: `Use verk setup-mcp --client ${client.id} --team ${team.id} to preview your configuration.`,
        }));
      }
    } catch (err) {
      reportError(err);
    }
  };

  const rollbackClient = async (client: AgentClientCard) => {
    try {
      const path = await invokeTauri<string>("rollback_mcp_client", { client: client.id });
      if (path) {
        setInstallNotes((prev) => ({
          ...prev,
          [client.id]: `Restored previous backup at ${path}.`,
        }));
        toast({
          title: `${client.name} config rolled back`,
          description: `Restored backup for ${path}`,
          tone: "warning",
        });
      }
    } catch (err) {
      reportError(err);
    }
  };

  const installSkill = async (targetId: string, label: string) => {
    try {
      const result = await invokeTauri<string>("install_verk_skill", { target: targetId });
      if (result) {
        setSkillNote(`${label}: ${result}`);
        toast({
          title: `Verk Skill installed for ${label}`,
          description: result,
          tone: "success",
        });
      } else {
        setSkillNote(
          "Running in browser mode — use Download verk-skill.zip to extract the skill into your agent’s skills folder.",
        );
      }
    } catch (err) {
      reportError(err);
    }
  };

  if (device) return <main className="h-full overflow-y-auto"><DeviceBoard team={team} onExit={() => setDevice(false)} /></main>;
  return (
    <div className="flex h-full flex-col overflow-hidden">
      <PageHeader
        actions={
          <div className="flex items-center gap-2">
            {"__TAURI_INTERNALS__" in window && <Button size="sm" variant="secondary" onClick={() => setDevice(true)}>Device tasks</Button>}
            <Button
              loading={probing}
              onClick={() => void runSelfTest()}
              size="sm"
              variant="secondary"
            >
              <IconRefresh size={12} />
              Test MCP
            </Button>
            <a
              className="inline-flex h-7 items-center gap-1.5 rounded-md bg-accent px-2.5 text-[12px] font-medium text-accent-foreground transition-opacity hover:opacity-90"
              download="verk-skill.zip"
              href="/api/mcp/skill.zip"
            >
              <IconDownload size={12} />
              Download Verk Skill
            </a>
          </div>
        }
        count={toolsQ.data?.length}
        icon={<IconBolt size={15} />}
        title="MCP & AI Agents Hub"
      />

      <div className="verk-scroll-thin flex-1 overflow-y-auto p-6">
        <div className="mx-auto max-w-5xl space-y-6">
          <RepositoryPanel team={team} />
          {/* 1. Live Server Status & Endpoints */}
          <section className="rounded-xl border border-separator bg-surface p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-[15px] font-semibold text-foreground">
                    Local Streamable HTTP MCP Server
                  </h2>
                  <Badge tone="success">OAuth 2.1 + PKCE</Badge>
                  <Badge tone="accent">Zero API keys</Badge>
                </div>
                {connectedAppsQ.data && <p className="mt-2 text-[12px]">{lastUsed?.lastUsedAt ? "Last OAuth activity · " + lastUsed.appName + " · " + formatRelativeTime(lastUsed.lastUsedAt) : "No editor OAuth activity recorded for this team."}</p>}
                <p className="mt-1 text-[12px] text-muted">
                  AI agents on this machine connect directly to your local Verk workspace for{" "}
                  <span className="font-medium text-foreground">{team.name}</span>. When an agent
                  clicks Connect, Verk opens an approval prompt — no manual API keys required.
                </p>
              </div>
              {probeState && (
                <div className="flex items-center gap-2 rounded-lg border border-separator bg-background px-3 py-1.5 text-[12px]">
                  {probeState.ok ? <IconCheck className="text-success" size={13} /> : <span className="text-danger">Team check failed</span>}
                  <span className="font-medium text-foreground">{probeState.toolCount} tools</span>
                  <span className="font-mono text-muted">{probeState.latencyMs} ms</span>
                </div>
              )}
            </div>

            <div className="mt-4 grid gap-2.5 md:grid-cols-2">
              {[
                { label: "Standard MCP (Full Read + Write)", url: mcpUrl },
                { label: "Read-Only MCP (Safe Discovery)", url: mcpReadonlyUrl },
                { label: "Linear-Compatible MCP Profile", url: mcpLinearUrl },
                { label: "Agent Discovery Guide (llms.txt)", url: `${origin}/llms.txt` },
              ].map((ep) => (
                <div
                  className="flex items-center justify-between gap-2 rounded-lg border border-separator bg-background px-3 py-2"
                  key={ep.label}
                >
                  <div className="min-w-0">
                    <div className="text-[11px] font-medium text-muted">{ep.label}</div>
                    <div className="truncate font-mono text-[12px] text-foreground">{ep.url}</div>
                  </div>
                  <CopyButton label="Copy" value={ep.url} />
                </div>
              ))}
            </div>
          </section>

          <section className="rounded-xl border border-separator bg-background p-5">
            <h2 className="text-[15px] font-semibold">Connect a repository to {team.name}</h2>
            <p className="mt-1 text-[13px] text-muted">Run in a trusted repository root with the Verk CLI. The project configuration uses this team’s URL and contains no API key. Omit <code>--write</code> to preview.</p>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <select aria-label="Repository client" className="rounded-md border border-separator bg-field-background px-3 py-2 text-[13px]" value={repositoryClient} onChange={e => setRepositoryClient(e.target.value)}>
                {AGENT_CLIENTS.filter(c => ["codex", "cursor", "claude-code", "vscode"].includes(c.id)).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
              <code className="min-w-0 flex-1 break-all text-[12px]">verk setup-mcp --client {repositoryClient} --team {team.id} --repo . --write</code>
              <CopyButton label="Copy command" value={`verk setup-mcp --client ${repositoryClient} --team ${team.id} --repo . --write`} />
            </div>
            <p className="mt-2 text-[12px] text-muted">Restart your editor, approve access to {team.name} and check <code>whoami</code> before editing issues. The installation below changes your user-wide configuration.</p>
          </section>

          {/* 2. One-Click Connect AI Agents Grid */}
          <section className="rounded-xl border border-separator bg-surface p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-[15px] font-semibold text-foreground">
                  One-Click Connect AI Agents & IDEs
                </h2>
                <p className="mt-0.5 text-[12px] text-muted">
                  Writes a clean URL-only OAuth 2.1 MCP entry from the Verk desktop app. Zero
                  plaintext secrets are ever saved to config files.
                </p>
              </div>
              <CopyButton label="Copy MCP JSON" value={mcpSnippet} />
            </div>

            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {AGENT_CLIENTS.map((client) => (
                <div
                  className="flex flex-col justify-between rounded-lg border border-separator bg-background p-4"
                  key={client.id}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[13px] font-semibold text-foreground">
                        {client.name}
                      </span>
                      <Badge mono tone="neutral">
                        OAuth
                      </Badge>
                    </div>
                    <p className="mt-1 text-[12px] text-muted">{client.tagline}</p>
                    <div className="mt-2 truncate font-mono text-[11px] text-muted">
                      {client.configPath}
                    </div>
                  </div>

                  <div className="mt-3 space-y-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        onClick={() => void connectClient(client)}
                        size="xs"
                        variant="primary"
                      >
                        <IconLink size={11} />
                        Install & Connect
                      </Button>
                      <Button
                        onClick={() => void rollbackClient(client)}
                        size="xs"
                        variant="ghost"
                      >
                        Rollback
                      </Button>
                      {client.skillTarget && (
                        <Button
                          onClick={() => void installSkill(client.skillTarget!, client.name)}
                          size="xs"
                          variant="secondary"
                        >
                          <IconDownload size={11} />
                          Install Skill
                        </Button>
                      )}
                    </div>
                    {installNotes[client.id] && (
                      <p className="text-[11px] text-success">{installNotes[client.id]}</p>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* 3. Verk Agent Skill Installer & Download */}
          <section className="rounded-xl border border-separator bg-surface p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="max-w-2xl">
                <div className="flex items-center gap-2">
                  <IconDocs className="text-accent" size={15} />
                  <h2 className="text-[15px] font-semibold text-foreground">
                    Verk Agent Skill (SKILL.md + References)
                  </h2>
                </div>
                <p className="mt-1 text-[12px] text-muted">
                  Teaches your AI coding agents Verk’s exact domain rules: duplicate search before
                  creating issues, custom `workflowStatusId` board columns, optimistic concurrency
                  on docs, and the delegated **Claim → Heartbeat → Proposal → Result** lifecycle.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <a
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-separator bg-background px-3 text-[12px] font-medium text-foreground hover:bg-default"
                  href="/api/mcp/skill.md"
                  rel="noreferrer"
                  target="_blank"
                >
                  <IconExternal size={12} />
                  View SKILL.md
                </a>
                <a
                  className="inline-flex h-8 items-center gap-1.5 rounded-md bg-accent px-3 text-[12px] font-medium text-accent-foreground hover:opacity-90"
                  download="verk-skill.zip"
                  href="/api/mcp/skill.zip"
                >
                  <IconDownload size={12} />
                  Download verk-skill.zip
                </a>
              </div>
            </div>

            <div className="mt-4 flex flex-wrap gap-2">
              {SKILL_TARGETS.map((target) => (
                <Button
                  key={target.id}
                  onClick={() => void installSkill(target.id, target.label)}
                  size="sm"
                  variant="secondary"
                >
                  <IconDownload size={12} />
                  Install to {target.label}
                  <span className="ml-1 font-mono text-[10px] text-muted">{target.path}</span>
                </Button>
              ))}
            </div>
            {skillNote && (
              <p className="mt-3 rounded-md border border-separator bg-background px-3 py-2 font-mono text-[12px] text-success">
                {skillNote}
              </p>
            )}
          </section>

          {/* 4. Connected AI Agents (OAuth 2.1 Grants) */}
          <section className="rounded-xl border border-separator bg-surface p-5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <IconShield className="text-muted" size={15} />
                <h2 className="text-[15px] font-semibold text-foreground">
                  Connected AI Agents & OAuth Grants
                </h2>
              </div>
              <Link
                className="text-[12px] font-medium text-accent hover:underline"
                to={`/t/${team.slug}/agents`}
              >
                Open Coding Agents Console →
              </Link>
            </div>
            <p className="mt-0.5 text-[12px] text-muted">
              Every authorized IDE or coding agent receives a short-lived access token with
              automatic refresh rotation. Revoke any client immediately below.
            </p>

            <div className="mt-4 space-y-2">
              {(connectedAppsQ.data?.apps ?? []).length === 0 ? (
                <div className="rounded-lg border border-separator bg-background px-4 py-5 text-center text-[12px] text-muted">
                  No OAuth clients connected yet. Click{" "}
                  <span className="font-medium text-foreground">Install & Connect</span> on an IDE
                  above, then click Connect inside your IDE to approve access in Verk.
                </div>
              ) : (
                (connectedAppsQ.data?.apps ?? []).map((app) => (
                  <div
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-separator bg-background px-4 py-3"
                    key={app.id}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <IconAgents className="text-accent" size={13} />
                        <span className="text-[13px] font-medium text-foreground">
                          {app.appName}
                        </span>
                        <Badge tone="neutral">{app.teamName}</Badge>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-muted">
                        <span className="font-mono">Scopes: {app.scopes.join(" ")}</span>
                        <span>·</span>
                        <span>
                          {app.lastUsedAt
                            ? `Active ${formatRelativeTime(app.lastUsedAt)}`
                            : `Authorized ${formatRelativeTime(app.createdAt)}`}
                        </span>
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
                          toast({ title: `Revoked ${app.appName}`, tone: "success" });
                        } catch (err) {
                          reportError(err);
                        }
                      }}
                      size="xs"
                      variant="secondary"
                    >
                      Revoke access
                    </Button>
                  </div>
                ))
              )}
            </div>
          </section>

          {/* 5. Solo Developer + AI Agent Quickstart Guide */}
          <section className="rounded-xl border border-separator bg-surface p-5">
            <h2 className="text-[15px] font-semibold text-foreground">
              Solo Developer + AI Agent Workflow Guide
            </h2>
            <div className="mt-3 grid gap-3 md:grid-cols-4">
              {[
                {
                  step: "1",
                  title: "Install MCP Config",
                  body: "Click Install & Connect above for Cursor, Claude, Codex, VS Code, Windsurf, or PostQode.",
                },
                {
                  step: "2",
                  title: "Approve in Verk",
                  body: "Click Authenticate in your IDE. Verk opens its local OAuth consent screen — click Approve once.",
                },
                {
                  step: "3",
                  title: "Install Verk Skill",
                  body: "Click Install Skill (or download verk-skill.zip) so agents follow your custom board & doc rules.",
                },
                {
                  step: "4",
                  title: "Delegate & Review",
                  body: "Agents reserve work and submit evidence. Review their results in Today.",
                },
              ].map((item) => (
                <div
                  className="rounded-lg border border-separator bg-background p-3.5"
                  key={item.step}
                >
                  <div className="inline-flex size-5 items-center justify-center rounded-full bg-accent text-[11px] font-semibold text-accent-foreground">
                    {item.step}
                  </div>
                  <div className="mt-2 text-[13px] font-semibold text-foreground">{item.title}</div>
                  <p className="mt-1 text-[12px] text-muted">{item.body}</p>
                </div>
              ))}
            </div>
          </section>

          {/* 6. Searchable Live MCP Tool Catalog */}
          <section className="rounded-xl border border-separator bg-surface p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-[15px] font-semibold text-foreground">
                  Live MCP Tool Catalog ({filteredTools.length})
                </h2>
                <p className="mt-0.5 text-[12px] text-muted">
                  Authoritative tools served directly by your running Verk MCP server.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-0.5 rounded-md border border-separator bg-background p-0.5">
                  {(
                    [
                      ["full", "Full"],
                      ["readonly", "Read-only"],
                      ["linear", "Linear mode"],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                        profile === id
                          ? "bg-accent text-accent-foreground"
                          : "text-muted hover:text-foreground"
                      }`}
                      key={id}
                      onClick={() => setProfile(id)}
                      type="button"
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <div className="relative flex items-center">
                  <IconSearch className="pointer-events-none absolute left-2.5 text-muted" size={12} />
                  <input
                    aria-label="Filter MCP tools"
                    className="h-7 w-48 rounded-md border border-separator bg-field-background pr-2.5 pl-7 text-[12px] text-foreground placeholder:text-muted focus:border-accent focus:outline-none"
                    onChange={(e) => setToolFilter(e.target.value)}
                    placeholder="Filter tools…"
                    value={toolFilter}
                  />
                </div>
              </div>
            </div>

            <div className="mt-4 grid gap-2 sm:grid-cols-2">
              {filteredTools.map((tool) => (
                <div
                  className="rounded-lg border border-separator bg-background px-3 py-2.5"
                  key={tool.name}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[12px] font-semibold text-foreground">
                      {tool.name}
                    </span>
                    {tool.annotations?.destructiveHint ? (
                      <Badge tone="danger">destructive</Badge>
                    ) : tool.annotations?.readOnlyHint ? (
                      <Badge tone="neutral">read</Badge>
                    ) : (
                      <Badge tone="accent">write</Badge>
                    )}
                  </div>
                  {tool.description && (
                    <p className="mt-1 line-clamp-2 text-[11px] text-muted">{tool.description}</p>
                  )}
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}