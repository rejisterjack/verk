"use client";

import { Button } from "@heroui/react";
import { useState } from "react";
import {
  SparklesIcon,
  CommandLineIcon,
  ClipboardDocumentCheckIcon,
  ClipboardDocumentIcon,
  ArrowRightIcon,
  PlayIcon,
  CheckCircleIcon,
} from "@heroicons/react/24/outline";
import NextLink from "next/link";

const configSnippets = {
  cursor: `{
  "mcpServers": {
    "verk": {
      "url": "https://your-verk.vercel.app/api/mcp",
      "headers": {
        "Authorization": "Bearer verk_live_..."
      }
    }
  }
}`,
  claude: `# Add Verk to Claude Code CLI
claude mcp add verk \\
  https://your-verk.vercel.app/api/mcp \\
  --header "Authorization: Bearer verk_live_..."`,
  windsurf: `{
  "mcpServers": {
    "verk": {
      "serverUrl": "https://your-verk.vercel.app/api/mcp",
      "apiKey": "verk_live_..."
    }
  }
}`,
};

export function McpShowcase() {
  const [activeTab, setActiveTab] = useState<"cursor" | "claude" | "windsurf">(
    "cursor",
  );
  const [copied, setCopied] = useState(false);
  const [simStep, setSimStep] = useState<number>(0);
  const [isSimulating, setIsSimulating] = useState(false);

  const handleCopy = () => {
    navigator.clipboard.writeText(configSnippets[activeTab]);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const runSimulation = () => {
    if (isSimulating) return;
    setIsSimulating(true);
    setSimStep(1);

    setTimeout(() => {
      setSimStep(2);
      setTimeout(() => {
        setSimStep(3);
        setIsSimulating(false);
      }, 1200);
    }, 1000);
  };

  return (
    <section className="relative overflow-hidden border-t border-separator bg-surface/65 py-24 dark:bg-surface/40">
      {/* Background glow */}
      <div
        aria-hidden
        className="pointer-events-none absolute bottom-10 right-12 h-72 w-72 rounded-full bg-accent/10 blur-3xl"
      />

      <div className="mx-auto max-w-6xl px-6">
        <div className="grid gap-12 lg:grid-cols-12 lg:items-center">
          {/* Left Column: Context & Copy */}
          <div className="min-w-0 space-y-6 lg:col-span-6">
            <div className="inline-flex items-center gap-2 rounded-full border border-accent/30 bg-accent-soft px-3 py-1 text-xs font-mono font-semibold text-accent-soft-foreground">
              <SparklesIcon className="h-4 w-4" />
              <span>Native Model Context Protocol (MCP)</span>
            </div>

            <h2 className="font-display text-3xl font-semibold tracking-[-0.03em] text-foreground sm:text-4xl">
              Built for AI agents.
              <br />
              <span className="text-muted">Not an afterthought.</span>
            </h2>

            <p className="text-base leading-relaxed text-muted sm:text-lg">
              Verk includes a built-in MCP server exposed as a standard Next.js
              API route. Point{" "}
              <span className="text-foreground font-medium">Claude Code</span>,{" "}
              <span className="text-foreground font-medium">Cursor</span>, or{" "}
              <span className="text-foreground font-medium">Windsurf</span> at
              your deployment URL. Your agents can inspect backlogs, assign
              sprint tickets, and mark bugs done without custom plugins.
            </p>

            {/* Config Snippet Switcher */}
            <div className="rounded-lg border border-separator bg-overlay p-4 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-separator pb-3">
                <div className="flex gap-1.5">
                  {(["cursor", "claude", "windsurf"] as const).map((tab) => (
                    <Button
                      key={tab}
                      aria-pressed={activeTab === tab}
                      className={`h-7 rounded-md border px-3 font-mono text-xs font-medium capitalize ${activeTab === tab ? "border-transparent bg-accent font-semibold text-accent-foreground" : "border-transparent text-muted hover:bg-default hover:text-foreground"}`}
                      size="sm"
                      variant="ghost"
                      onPress={() => setActiveTab(tab)}
                    >
                      {tab}
                    </Button>
                  ))}
                </div>

                <Button
                  className="h-7 items-center gap-1.5 px-2.5 font-mono text-xs text-muted hover:bg-default hover:text-foreground"
                  size="sm"
                  variant="ghost"
                  onPress={handleCopy}
                >
                  {copied ? (
                    <>
                      <ClipboardDocumentCheckIcon className="h-4 w-4 text-success" />
                      <span className="text-success">Copied</span>
                    </>
                  ) : (
                    <>
                      <ClipboardDocumentIcon className="h-4 w-4" />
                      <span>Copy Config</span>
                    </>
                  )}
                </Button>
              </div>

              <pre className="mt-3 overflow-x-auto rounded-md border border-separator/70 bg-surface/75 p-3 font-mono text-xs leading-relaxed text-foreground">
                {configSnippets[activeTab]}
              </pre>
            </div>

            <div>
              <NextLink
                className="inline-flex min-h-7 items-center gap-2 text-sm font-semibold text-accent hover:underline"
                href="/docs#mcp"
              >
                Read MCP integration specification
                <ArrowRightIcon className="h-4 w-4" />
              </NextLink>
            </div>
          </div>

          {/* Right Column: Live Terminal Simulation */}
          <div className="min-w-0 lg:col-span-6">
            <div className="overflow-hidden rounded-xl border border-separator bg-overlay shadow-xl">
              {/* Terminal Titlebar */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-separator bg-surface/80 px-4 py-3">
                <div className="flex items-center gap-2">
                  <CommandLineIcon className="h-4 w-4 text-accent" />
                  <span className="font-mono text-xs font-semibold text-foreground">
                    agent-session: claude-code
                  </span>
                </div>
                <Button
                  className="h-8 items-center gap-1.5 rounded-md px-3 font-mono text-xs font-semibold shadow-xs"
                  isDisabled={isSimulating}
                  size="sm"
                  onPress={runSimulation}
                >
                  <PlayIcon className="h-3.5 w-3.5" />
                  <span>
                    {isSimulating
                      ? "Executing..."
                      : simStep >= 3
                        ? "Replay Simulation"
                        : "Run Agent Simulation"}
                  </span>
                </Button>
              </div>

              {/* Console log area */}
              <div className="min-h-[310px] space-y-3 bg-surface/40 p-5 font-mono text-xs">
                <div className="text-muted">
                  <span className="text-accent font-semibold">$</span> claude
                  &quot;Inspect failing auth test and file an urgent issue in
                  Verk&quot;
                </div>

                <div className="text-muted">
                  ⚡ Connected to MCP server at{" "}
                  <span className="text-foreground">/api/mcp</span>
                </div>

                {simStep >= 1 && (
                  <div className="text-foreground transition-all duration-300">
                    &gt; Agent parsed test runner:{" "}
                    <span className="text-danger font-medium">
                      1 failure in auth-session.test.ts
                    </span>
                  </div>
                )}

                {simStep >= 2 && (
                  <div className="rounded-md border border-accent/30 bg-accent-soft p-3 text-accent-soft-foreground transition-all duration-300">
                    <div className="font-semibold flex items-center justify-between">
                      <span>Calling MCP tool: create_issue</span>
                      <span className="text-[11px] uppercase tracking-wider">
                        JSON-RPC 2.0
                      </span>
                    </div>
                    <pre className="mt-2 text-[11px] leading-tight text-foreground/80 overflow-x-auto">
                      {`{
  "title": "Fix Auth.js token expiry clock drift",
  "priority": "Urgent",
  "cycle": "Cycle 4",
  "label": "auth"
}`}
                    </pre>
                  </div>
                )}

                {simStep >= 3 && (
                  <div className="rounded-md border border-success/30 bg-success-soft p-3 text-success-soft-foreground transition-all duration-300">
                    <div className="flex items-center justify-between font-semibold">
                      <div className="flex items-center gap-1.5">
                        <CheckCircleIcon className="h-4 w-4" />
                        <span>MCP 200 OK — Issue #VRK-44 Created</span>
                      </div>
                      <span className="font-mono text-[11px] text-success-soft-foreground">
                        18ms
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-foreground/80">
                      Issue placed on the Verk Kanban board in &quot;Todo&quot;
                      and assigned to current sprint cycle.
                    </p>
                  </div>
                )}

                {simStep === 0 && (
                  <div className="rounded-lg border border-dashed border-separator/70 p-6 text-center text-muted">
                    Click{" "}
                    <span className="text-accent font-semibold">
                      &quot;Run Agent Simulation&quot;
                    </span>{" "}
                    above to watch a sample of Claude filing an issue.
                  </div>
                )}
              </div>

              {/* Terminal Footer */}
              <div className="flex items-center justify-between border-t border-separator bg-surface/80 px-4 py-2 text-[11px] font-mono text-muted">
                <span>Protocol: Model Context Protocol v1.0</span>
                <span className="text-accent font-semibold">
                  Zero middleware required
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
