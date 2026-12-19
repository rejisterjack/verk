import { Metadata } from "next";
import NextLink from "next/link";

import { DocsCodeBlock } from "@/components/docs/code-block";
import { siteConfig } from "@/config/site";

export const metadata: Metadata = { title: "Docs" };

function InlineCode({ children }: { children: React.ReactNode }) {
  return (
    <code className="rounded border border-separator/80 bg-surface px-1.5 py-0.5 font-mono text-[13px] text-foreground">
      {children}
    </code>
  );
}

function DocCard({
  id,
  eyebrow,
  title,
  children,
  className = "",
}: {
  id?: string;
  eyebrow: string;
  title: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section
      className={`min-w-0 scroll-mt-24 rounded-xl border border-separator bg-overlay p-6 shadow-xs sm:p-8 ${className}`}
      id={id}
    >
      <p className="font-mono text-[11px] font-semibold uppercase tracking-widest text-accent">
        {eyebrow}
      </p>
      <h2 className="mt-2 font-display text-2xl font-semibold tracking-tight text-foreground">
        {title}
      </h2>
      <div className="mt-5 space-y-4 text-sm leading-relaxed text-muted">
        {children}
      </div>
    </section>
  );
}

const toc = [
  { href: "#deploy", label: "01 Deploy" },
  { href: "#local", label: "02 Local Dev" },
  { href: "#mcp", label: "03 MCP" },
  { href: "#api", label: "04 REST API" },
  { href: "#operations", label: "05 Operations" },
  { href: "#migrate-from-linear", label: "06 Linear Import" },
  { href: "#offline", label: "07 Offline PWA" },
  { href: "#caveats", label: "08 Caveats" },
];

export default function DocsPage() {
  return (
    <div className="relative overflow-hidden verk-grain">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-[440px] verk-grid [mask-image:radial-gradient(ellipse_75%_85%_at_50%_0%,black,transparent)]"
      />
      <article className="relative z-10 mx-auto max-w-6xl px-6 py-20">
        <header className="mx-auto max-w-3xl text-center">
          <p className="font-mono text-xs font-semibold uppercase tracking-widest text-accent">
            Self-host
          </p>
          <h1 className="mt-3 font-display text-4xl font-semibold tracking-[-0.035em] text-foreground sm:text-5xl">
            Getting started
          </h1>
          <p className="mx-auto mt-4 max-w-2xl text-base leading-relaxed text-muted sm:text-lg">
            Set DATABASE_URL, DIRECT_URL, AUTH_SECRET, and AUTH_URL. A live
            board in under five minutes.
          </p>

          <nav
            aria-label="Documentation sections"
            className="mt-8 flex flex-wrap items-center justify-center gap-2"
          >
            {toc.map((item) => (
              <a
                key={item.href}
                className="inline-flex h-8 items-center rounded-md border border-separator bg-overlay px-3 font-mono text-xs font-medium text-muted shadow-xs transition-colors hover:border-foreground/30 hover:text-foreground"
                href={item.href}
              >
                {item.label}
              </a>
            ))}
          </nav>
        </header>

        <div className="mt-12 grid gap-6 lg:grid-cols-2">
          <DocCard eyebrow="01" id="deploy" title="Deploy to Vercel">
            <ol className="list-decimal space-y-3 pl-5">
              <li>
                Create a Neon project and copy the pooled{" "}
                <InlineCode>DATABASE_URL</InlineCode> and non-pooler{" "}
                <InlineCode>DIRECT_URL</InlineCode>.
              </li>
              <li>
                Click{" "}
                <a
                  className="font-medium text-accent hover:underline"
                  href={siteConfig.links.deploy}
                  rel="noopener noreferrer"
                  target="_blank"
                >
                  Deploy to Vercel
                </a>{" "}
                and set the four required variables:{" "}
                <InlineCode>DATABASE_URL</InlineCode>,{" "}
                <InlineCode>DIRECT_URL</InlineCode>,{" "}
                <InlineCode>AUTH_SECRET</InlineCode>, and{" "}
                <InlineCode>AUTH_URL</InlineCode>.
              </li>
              <li>
                Set <InlineCode>AUTH_URL</InlineCode> to your production URL.
                Prisma runs <InlineCode>migrate deploy</InlineCode> during the
                build.
              </li>
            </ol>
          </DocCard>

          <DocCard eyebrow="02" id="local" title="Local development">
            <DocsCodeBlock
              code={`cp .env.example .env
bun install
bun run db:migrate
bun run dev`}
              label="shell"
            />
            <p>
              The database starts empty and is never seeded: register an account
              at <InlineCode>/register</InlineCode>, or sign in with GitHub if
              you set <InlineCode>AUTH_GITHUB_ID</InlineCode> and{" "}
              <InlineCode>AUTH_GITHUB_SECRET</InlineCode>. The OAuth callback is{" "}
              <InlineCode>{"{AUTH_URL}/api/auth/callback/github"}</InlineCode>.
              On a private host, <InlineCode>AUTH_ALLOWED_GITHUB</InlineCode>{" "}
              limits which GitHub accounts can sign in. This site does not
              publish a shared password.
            </p>
          </DocCard>

          <DocCard
            className="lg:col-span-2"
            eyebrow="03"
            id="mcp"
            title="MCP for AI agents"
          >
            <p>
              Point your agent at{" "}
              <InlineCode>{"{AUTH_URL}/api/mcp"}</InlineCode>. That is the whole
              setup: the host registers itself, opens Verk for you to sign in,
              and you choose the team and the access level. For a host that must
              never write, use{" "}
              <InlineCode>{"{AUTH_URL}/api/mcp/readonly"}</InlineCode>.
            </p>
            <p>
              For reliable workflows, install the portable Verk Agent Skill from{" "}
              <a
                className="font-medium text-accent hover:underline"
                href={`${siteConfig.links.github}/tree/main/.agents/skills/verk`}
                rel="noopener noreferrer"
                target="_blank"
              >
                .agents/skills/verk
              </a>
              . Codex and Cursor discover it automatically inside this
              repository. To use it from any project, copy the complete folder,
              including its references, to{" "}
              <InlineCode>~/.agents/skills/verk</InlineCode>. The skill supplies
              workflow guidance; MCP supplies authenticated access to one Verk
              team.
            </p>
            <DocsCodeBlock
              code={`{
  "mcpServers": {
    "verk": {
      "url": "https://your-app.vercel.app/api/mcp"
    }
  }
}`}
              label="mcp.json"
            />
            <p>
              Claude Code and Codex CLI connect from the terminal and sign in
              when they first need to:
            </p>
            <DocsCodeBlock
              code={`claude mcp add --transport http verk https://your-app.vercel.app/api/mcp
codex mcp add verk --url https://your-app.vercel.app/api/mcp`}
              label="terminal"
            />
            <p>
              For an unattended agent, create a key in Team Settings → API keys
              and send <InlineCode>Authorization: Bearer verk_…</InlineCode>{" "}
              instead. Every host&apos;s steps are in{" "}
              <a
                className="font-medium text-accent hover:underline"
                href={`${siteConfig.links.github}/blob/main/docs/mcp.md`}
                rel="noopener noreferrer"
                target="_blank"
              >
                docs/mcp.md
              </a>
              .
            </p>
            <p>
              78 tools in five parts: issues, planning, knowledge, agent and
              admin. A host with a small tool budget can take one part with{" "}
              <InlineCode>{"?tools="}</InlineCode> on the MCP URL; without it
              every tool is offered. The <InlineCode>tools/list</InlineCode>{" "}
              response from the server is the authoritative inventory. REST
              lives under <InlineCode>/api/teams</InlineCode>, and the
              machine-readable catalog is at{" "}
              <InlineCode>/api/openapi</InlineCode>.
            </p>
            <p>
              The first-five-minutes guide, error codes and limits:{" "}
              <a
                className="font-medium text-accent hover:underline"
                href={`${siteConfig.links.github}/blob/main/docs/agent-quickstart.md`}
                rel="noopener noreferrer"
                target="_blank"
              >
                docs/agent-quickstart.md
              </a>
              , and the machine-readable summary is{" "}
              <a
                className="font-medium text-accent hover:underline"
                href="/llms.txt"
              >
                /llms.txt
              </a>
              .
            </p>
          </DocCard>

          <DocCard
            className="lg:col-span-2"
            eyebrow="04"
            id="api"
            title="REST API, webhooks and the SDK"
          >
            <p>
              Everything the MCP server can do is also a REST API: team-scoped
              routes under <InlineCode>/api/teams</InlineCode> and workspace
              routes under <InlineCode>/api/workspaces</InlineCode>,
              authenticated with the same <InlineCode>Bearer</InlineCode> key.
              The machine-readable catalog is{" "}
              <NextLink
                className="font-medium text-accent hover:underline"
                href="/api/openapi"
                prefetch={false}
              >
                /api/openapi
              </NextLink>
              .
            </p>
            <ul className="list-disc space-y-2 pl-5">
              <li>
                <strong className="text-foreground">Errors</strong> are JSON:{" "}
                <InlineCode>{"{ error, code, details }"}</InlineCode>. Writes
                that can race take an <InlineCode>If-Match</InlineCode> revision
                and answer 409 instead of overwriting.
              </li>
              <li>
                <strong className="text-foreground">Outbound webhooks</strong>{" "}
                sign every delivery with{" "}
                <InlineCode>X-Verk-Signature</InlineCode> (HMAC-SHA256 of the
                raw body) and retry with backoff. The event catalog and
                verification guide:{" "}
                <a
                  className="font-medium text-accent hover:underline"
                  href={`${siteConfig.links.github}/blob/main/docs/webhooks.md`}
                  rel="noopener noreferrer"
                  target="_blank"
                >
                  docs/webhooks.md
                </a>
                .
              </li>
              <li>
                <strong className="text-foreground">TypeScript SDK</strong>: a
                single zero-dependency file —{" "}
                <a
                  className="font-medium text-accent hover:underline"
                  href={`${siteConfig.links.github}/blob/main/sdk/README.md`}
                  rel="noopener noreferrer"
                  target="_blank"
                >
                  sdk/README.md
                </a>
                .
              </li>
            </ul>
          </DocCard>

          <DocCard
            className="lg:col-span-2"
            eyebrow="05"
            id="operations"
            title="Self-hosting and operations"
          >
            <p>
              A private host is a normal deployment: sign-in is required and
              data stays in your database. The operator guides live in the
              repository:
            </p>
            <ul className="list-disc space-y-2 pl-5">
              <li>
                <a
                  className="font-medium text-accent hover:underline"
                  href={`${siteConfig.links.github}/blob/main/docs/deployment.md`}
                  rel="noopener noreferrer"
                  target="_blank"
                >
                  docs/deployment.md
                </a>{" "}
                — first deploy, upgrades, rollback, the cron topology (including
                the unscheduled jobs route) and what to watch.
              </li>
              <li>
                <a
                  className="font-medium text-accent hover:underline"
                  href={`${siteConfig.links.github}/blob/main/docs/runbooks/backup-restore.md`}
                  rel="noopener noreferrer"
                  target="_blank"
                >
                  docs/runbooks/
                </a>{" "}
                — backup and restore drills, secret rotation, incident response.
              </li>
              <li>
                <a
                  className="font-medium text-accent hover:underline"
                  href={`${siteConfig.links.github}/blob/main/docs/README.md`}
                  rel="noopener noreferrer"
                  target="_blank"
                >
                  docs/README.md
                </a>{" "}
                — the full documentation index.
              </li>
            </ul>
          </DocCard>

          <DocCard
            className="lg:col-span-2"
            eyebrow="06"
            id="migrate-from-linear"
            title="Moving from Linear"
          >
            <p>
              Verk uses Linear vocabulary (Issues, Cycles, Projects, Triage,
              Inbox) and keyboard habits (⌘K, C to create, G then I for Inbox).
            </p>
            <ol className="list-decimal space-y-2 pl-5">
              <li>
                Open{" "}
                <strong className="text-foreground">Settings → Import</strong>{" "}
                on your team.
              </li>
              <li>
                Export a CSV from Linear (Issues → Export) and upload it, or
                paste a Linear personal API key for a one-shot GraphQL pull.
              </li>
              <li>
                Continue planning in Triage → Cycles → Board. Use Projects to
                group outcomes; pin Saved Views in the sidebar.
              </li>
            </ol>
            <p>
              CSV import surfaces created/total/errors and maps Labels and
              Project columns. Linear API import pages through results, stops at
              2,000 issues, and maps label and project names. Initiatives and
              SLA hour targets are included. A merged pull request can mark the
              linked issue Done. When GITHUB_TOKEN is set, a status change posts
              a comment on each linked pull request. Verk does not merge pull
              requests.
            </p>
          </DocCard>

          <DocCard eyebrow="07" id="offline" title="Install & offline">
            <p>
              Verk is a Progressive Web App. After you sign in and open a board
              once online, you can install it (browser install prompt, or iOS
              Share → Add to Home Screen) and keep working on issues without a
              network.
            </p>
            <ul className="list-disc space-y-2 pl-5">
              <li>
                <strong className="text-foreground">Works offline:</strong>{" "}
                board &amp; list reads; create / update / reorder / delete
                issues (including estimate, due date, project, and labels);
                queue comments and label assignments (synced when you
                reconnect).
              </li>
              <li>
                <strong className="text-foreground">Online only:</strong> auth,
                onboarding, team settings, members, API keys, cycles mutations,
                attachments (Blob), webhooks, import, MCP.
              </li>
              <li>
                Conflicts use server <InlineCode>revision</InlineCode> — you
                choose keep mine or keep server; no silent last-write-wins on
                title/description.
              </li>
              <li>
                Set <InlineCode>NEXT_PUBLIC_PWA_OFFLINE=false</InlineCode> to
                disable the outbox. The service worker still builds for
                installability.
              </li>
              <li>
                Neon cold starts still apply when the outbox flushes after idle.
              </li>
            </ul>
          </DocCard>

          <DocCard eyebrow="08" id="caveats" title="Honest caveats">
            <ul className="list-disc space-y-2 pl-5">
              <li>
                Neon free tier sleeps after inactivity — the first request after
                idle can be slow.
              </li>
              <li>
                Vercel Hobby does not allow commercial use; upgrade if you
                charge customers.
              </li>
              <li>
                Settings → Workflow can rename, reorder, and add statuses. The
                five built-in keys still map onto Issue.status; extra keys keep
                their own workflow row.
              </li>
              <li>
                Issue attachments, document images and large exports need object
                storage: <InlineCode>BLOB_READ_WRITE_TOKEN</InlineCode> for
                Vercel Blob, or <InlineCode>S3_ENDPOINT</InlineCode>,{" "}
                <InlineCode>S3_ACCESS_KEY_ID</InlineCode> and{" "}
                <InlineCode>S3_SECRET_ACCESS_KEY</InlineCode> for an
                S3-compatible store such as RustFS or MinIO.
              </li>
            </ul>
          </DocCard>
        </div>
      </article>
    </div>
  );
}
