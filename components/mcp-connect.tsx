"use client";

import { Button } from "@heroui/react";
import { useState } from "react";

type Client = {
  key: string;
  label: string;
  hint: string;
  snippet: (url: string) => string;
};

/**
 * How the common MCP hosts take a remote server. Every one of them discovers the authorization
 * server, registers itself and opens the consent screen when they first connect, so the snippets
 * carry a URL and nothing else. `docs/mcp.md` is the long form.
 */
const CLIENTS: Client[] = [
  {
    key: "claude",
    label: "Claude Code",
    hint: "Terminal",
    snippet: (url) => `claude mcp add --transport http verk ${url}`,
  },
  {
    key: "cline",
    label: "Cline",
    hint: "MCP Servers → Remote Servers, or the settings JSON",
    snippet: (url) =>
      JSON.stringify(
        { mcpServers: { verk: { type: "streamableHttp", url } } },
        null,
        2,
      ),
  },
  {
    key: "cursor",
    label: "Cursor",
    hint: "~/.cursor/mcp.json",
    snippet: (url) =>
      JSON.stringify({ mcpServers: { verk: { url } } }, null, 2),
  },
  {
    key: "vscode",
    label: "VS Code",
    hint: ".vscode/mcp.json",
    snippet: (url) =>
      JSON.stringify({ servers: { verk: { type: "http", url } } }, null, 2),
  },
  {
    key: "codex",
    label: "Codex",
    hint: "Terminal",
    snippet: (url) => `codex mcp add verk --url ${url}`,
  },
  {
    key: "windsurf",
    label: "Windsurf",
    hint: "mcp_config.json",
    snippet: (url) =>
      JSON.stringify({ mcpServers: { verk: { serverUrl: url } } }, null, 2),
  },
  {
    key: "any",
    label: "Any MCP client",
    hint: "A client that cannot sign in over OAuth: mcp-remote bridges it",
    snippet: (url) => `npx -y mcp-remote ${url}`,
  },
];

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);

  return (
    <Button
      aria-label={label}
      className="h-7 px-2 text-[12px]"
      size="sm"
      variant="ghost"
      onPress={async () => {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      }}
    >
      {copied ? "Copied" : "Copy"}
    </Button>
  );
}

/**
 * "Connect an agent", on the team's API settings. The server URL is the whole setup: a host
 * sends no credential, finds the authorization server from it, registers itself and sends the
 * person to the consent screen. The read-only URL is the same, for a host that must never write.
 */
export function McpConnect({ origin }: { origin: string }) {
  const [active, setActive] = useState(CLIENTS[0].key);
  const url = `${origin}/api/mcp`;
  const readonlyUrl = `${origin}/api/mcp/readonly`;
  const client = CLIENTS.find((entry) => entry.key === active) ?? CLIENTS[0];

  return (
    <section className="rounded-xl border border-separator bg-overlay p-5 shadow-sm">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[14px] font-semibold text-foreground">
          Connect an agent (MCP)
        </h2>
        <span className="rounded-md border border-separator bg-surface px-2 py-0.5 text-[11px] text-muted">
          Signs in with OAuth · no key to create
        </span>
      </div>
      <p className="text-[13px] leading-relaxed text-muted">
        Paste the server URL into Claude Code, Cline, Cursor, VS Code, Codex,
        Windsurf or any other MCP host. It signs you in through Verk, you pick
        the team and the access level, and it is connected. Nothing needs to be
        registered here, and you can revoke it under Account &rarr; Connected
        apps.
      </p>

      <div className="mt-3 space-y-2">
        <div className="flex items-center justify-between gap-2 rounded-md border border-separator bg-surface px-3 py-2">
          <code className="min-w-0 overflow-x-auto whitespace-nowrap font-mono text-[12px] text-foreground">
            {url}
          </code>
          <CopyButton label="Copy the MCP server URL" text={url} />
        </div>
        <div className="flex items-center justify-between gap-2 rounded-md border border-separator bg-surface px-3 py-2">
          <div className="min-w-0">
            <span className="block text-[11px] font-medium text-muted">
              Read-only server
            </span>
            <code className="block overflow-x-auto whitespace-nowrap font-mono text-[12px] text-foreground">
              {readonlyUrl}
            </code>
          </div>
          <CopyButton
            label="Copy the read-only MCP server URL"
            text={readonlyUrl}
          />
        </div>
      </div>

      <div
        aria-label="MCP host"
        className="mt-4 flex flex-wrap gap-1.5 border-b border-separator pb-3"
        role="group"
      >
        {CLIENTS.map((entry) => (
          <Button
            key={entry.key}
            aria-pressed={entry.key === client.key}
            size="sm"
            variant={entry.key === client.key ? "primary" : "ghost"}
            onPress={() => setActive(entry.key)}
          >
            {entry.label}
          </Button>
        ))}
      </div>
      <p className="mt-3 text-[12px] text-muted">{client.hint}</p>
      <div className="mt-1.5 flex items-start justify-between gap-2 rounded-md border border-separator bg-surface p-3">
        <pre className="min-w-0 flex-1 overflow-x-auto whitespace-pre font-mono text-[12px] leading-relaxed text-foreground">
          {client.snippet(url)}
        </pre>
        <CopyButton
          label="Copy this configuration"
          text={client.snippet(url)}
        />
      </div>
    </section>
  );
}
