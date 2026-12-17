import { headers } from "next/headers";
import { notFound } from "next/navigation";

import { McpConnect } from "@/components/mcp-connect";
import { SettingsHeader, SettingsPage } from "@/components/settings-page";
import { SettingsTabs } from "@/components/settings-tabs";
import { requestOrigin } from "@/lib/mcp/oauth-metadata";
import { requireTeamBySlug } from "@/lib/rbac";
import { WEBHOOK_EVENTS } from "@/lib/services/webhooks";

const GROUPS = [
  "issues",
  "comments",
  "cycles",
  "projects",
  "labels",
  "members",
  "views",
  "webhooks",
  "diagnostics",
];

export default async function ApiSettingsPage({
  params,
}: {
  params: Promise<{ teamSlug: string }>;
}) {
  const { teamSlug } = await params;
  let teamCtx;

  try {
    teamCtx = await requireTeamBySlug(teamSlug, "GUEST");
  } catch {
    notFound();
  }

  const teamId = teamCtx.team.id;
  // The origin this person is using, so the MCP URL pasted into a host is one that works for them.
  const origin = requestOrigin({ headers: await headers() });

  return (
    <SettingsPage width="md">
      <SettingsHeader
        description="Connect an AI agent over MCP with a URL, and reach REST groups under /api/teams. Webhooks you create can subscribe to these events."
        title="API & keys"
      />
      <SettingsTabs
        tabs={[
          {
            label: "API keys",
            href: `/t/${teamSlug}/settings/api-keys`,
            active: false,
          },
          {
            label: "REST & events reference",
            href: `/t/${teamSlug}/settings/api`,
            active: true,
          },
        ]}
      />

      <div className="space-y-5">
        <McpConnect origin={origin} />

        <section className="rounded-xl border border-separator bg-overlay p-5 shadow-sm">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-[14px] font-semibold text-foreground">
              REST endpoints
            </h2>
            <span className="rounded-md border border-separator bg-surface px-2 py-0.5 font-mono text-[11px] text-muted">
              teamId: {teamId}
            </span>
          </div>
          <ul className="grid gap-2">
            {GROUPS.map((group) => (
              <li
                key={group}
                className="overflow-x-auto rounded-md border border-separator bg-surface/60 px-3 py-2 font-mono text-[12px] text-foreground"
              >
                /api/teams/{teamId}/{group}
              </li>
            ))}
          </ul>
        </section>

        <section className="rounded-xl border border-separator bg-overlay p-5 shadow-sm">
          <h2 className="text-[14px] font-semibold text-foreground">
            Issue agent &amp; MCP
          </h2>
          <p className="mt-1.5 text-[13px] leading-relaxed text-muted">
            Send{" "}
            <code className="rounded bg-surface px-1.5 py-0.5 font-mono text-[12px] text-foreground">
              POST /api/agent
            </code>{" "}
            with{" "}
            <code className="rounded bg-surface px-1.5 py-0.5 font-mono text-[12px] text-foreground">
              Authorization: Bearer verk_…
            </code>{" "}
            and JSON{" "}
            <code className="rounded bg-surface px-1.5 py-0.5 font-mono text-[12px] text-foreground">
              teamId
            </code>{" "}
            plus{" "}
            <code className="rounded bg-surface px-1.5 py-0.5 font-mono text-[12px] text-foreground">
              prompt
            </code>{" "}
            (requires{" "}
            <code className="rounded bg-surface px-1.5 py-0.5 font-mono text-[12px] text-foreground">
              AI_API_KEY
            </code>
            ). This files and updates issues only. Use MCP at{" "}
            <code className="rounded bg-surface px-1.5 py-0.5 font-mono text-[12px] text-foreground">
              /api/mcp
            </code>{" "}
            when the agent needs the full tool list. Prompts asking to open or
            merge a pull request are refused.
          </p>
        </section>

        <section className="rounded-xl border border-separator bg-overlay p-5 shadow-sm">
          <h2 className="mb-3 text-[14px] font-semibold text-foreground">
            Webhook events
          </h2>
          <ul className="flex flex-wrap gap-2">
            {WEBHOOK_EVENTS.map((event) => (
              <li
                key={event}
                className="rounded-md border border-separator bg-surface px-2.5 py-1 font-mono text-[12px] text-foreground"
              >
                {event}
              </li>
            ))}
          </ul>
        </section>
      </div>
    </SettingsPage>
  );
}
