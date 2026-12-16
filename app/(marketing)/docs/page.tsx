import { Metadata } from "next";

import { siteConfig } from "@/config/site";

export const metadata: Metadata = { title: "Docs" };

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
      className={`min-w-0 rounded-xl border border-separator/80 bg-surface/80 p-6 backdrop-blur-sm sm:p-8 ${className}`}
      id={id}
    >
      <p className="font-mono text-[11px] font-semibold uppercase tracking-widest text-accent">
        {eyebrow}
      </p>
      <h2 className="mt-2 font-display text-2xl font-semibold tracking-tight text-foreground">
        {title}
      </h2>
      <div className="mt-5 space-y-4">{children}</div>
    </section>
  );
}

export default function DocsPage() {
  return (
    <div className="relative overflow-hidden verk-grain verk-grid">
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
        </header>

        <div className="mt-14 grid gap-6 lg:grid-cols-2">
          <DocCard eyebrow="01" title="Deploy to Vercel">
            <ol className="list-decimal space-y-3 pl-5 text-muted leading-relaxed">
              <li>
                Create a Neon project and copy the pooled{" "}
                <code className="font-mono text-sm text-foreground">
                  DATABASE_URL
                </code>{" "}
                and non-pooler{" "}
                <code className="font-mono text-sm text-foreground">
                  DIRECT_URL
                </code>
                .
              </li>
              <li>
                Click{" "}
                <a
                  className="font-medium text-accent"
                  href={siteConfig.links.deploy}
                  rel="noopener noreferrer"
                  target="_blank"
                >
                  Deploy to Vercel
                </a>{" "}
                and set the four required variables:{" "}
                <code className="font-mono text-sm text-foreground">
                  DATABASE_URL
                </code>
                ,{" "}
                <code className="font-mono text-sm text-foreground">
                  DIRECT_URL
                </code>
                ,{" "}
                <code className="font-mono text-sm text-foreground">
                  AUTH_SECRET
                </code>
                , and{" "}
                <code className="font-mono text-sm text-foreground">
                  AUTH_URL
                </code>
                .
              </li>
              <li>
                Set{" "}
                <code className="font-mono text-sm text-foreground">
                  AUTH_URL
                </code>{" "}
                to your production URL. Prisma runs{" "}
                <code className="font-mono text-sm text-foreground">
                  migrate deploy
                </code>{" "}
                during the build.
              </li>
            </ol>
          </DocCard>

          <DocCard eyebrow="02" title="Local development">
            <pre className="overflow-x-auto rounded-xl border border-separator/70 bg-background/80 p-4 font-mono text-sm text-foreground">{`cp .env.example .env
bun install
bun run db:migrate
bun run db:seed
bun run dev`}</pre>
            <p className="text-sm leading-relaxed text-muted">
              The seed script loads sample issues into your own database. Sign
              in with an account you create, or with GitHub if you set{" "}
              <code className="font-mono text-foreground">AUTH_GITHUB_ID</code>{" "}
              and{" "}
              <code className="font-mono text-foreground">
                AUTH_GITHUB_SECRET
              </code>
              . The OAuth callback is{" "}
              <code className="font-mono text-foreground">
                {"{AUTH_URL}/api/auth/callback/github"}
              </code>
              . On a private host,{" "}
              <code className="font-mono text-foreground">
                AUTH_ALLOWED_GITHUB
              </code>{" "}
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
            <p className="leading-relaxed text-muted">
              Create an API key in Team Settings → API keys, then point your
              agent at{" "}
              <code className="font-mono text-sm text-foreground">
                {"{AUTH_URL}/api/mcp"}
              </code>{" "}
              with{" "}
              <code className="font-mono text-sm text-foreground">
                Authorization: Bearer verk_…
              </code>
              .
            </p>
            <p className="leading-relaxed text-muted">
              For reliable workflows, install the portable Verk Agent Skill from{" "}
              <a
                className="font-medium text-accent"
                href={`${siteConfig.links.github}/tree/main/.agents/skills/verk`}
                rel="noopener noreferrer"
                target="_blank"
              >
                .agents/skills/verk
              </a>
              . Codex and Cursor discover it automatically inside this
              repository. To use it from any project, copy the complete folder,
              including its references, to{" "}
              <code className="font-mono text-sm text-foreground">
                ~/.agents/skills/verk
              </code>
              . The skill supplies workflow guidance; MCP supplies authenticated
              access to one Verk team.
            </p>
            <pre className="overflow-x-auto rounded-xl border border-separator/70 bg-background/80 p-4 font-mono text-sm text-foreground">{`{
  "mcpServers": {
    "verk": {
      "url": "https://your-app.vercel.app/api/mcp",
      "headers": {
        "Authorization": "Bearer verk_your_key"
      }
    }
  }
}`}</pre>
            <p className="text-sm leading-relaxed text-muted">
              Codex CLI can keep the key outside project files and register the
              deployment directly:
            </p>
            <pre className="overflow-x-auto rounded-xl border border-separator/70 bg-background/80 p-4 font-mono text-sm text-foreground">{`export VERK_API_KEY="verk_..."
codex mcp add verk \\
  --url "https://your-app.vercel.app/api/mcp" \\
  --bearer-token-env-var VERK_API_KEY`}</pre>
            <p className="text-sm leading-relaxed text-muted">
              73 tools in five parts: issues, planning, knowledge, agent and
              admin. A host with a small tool budget can take one part with{" "}
              <code className="font-mono text-sm text-foreground">
                {"?tools="}
              </code>{" "}
              on the MCP URL; without it every tool is offered. The{" "}
              <code className="font-mono text-sm text-foreground">
                tools/list
              </code>{" "}
              response from the server is the authoritative inventory. REST
              lives under{" "}
              <code className="font-mono text-sm text-foreground">
                /api/teams
              </code>
              , and the machine-readable catalog is at{" "}
              <code className="font-mono text-sm text-foreground">
                /api/openapi
              </code>
              .
            </p>
            <p className="text-sm leading-relaxed text-muted">
              The first-five-minutes guide, error codes and limits:{" "}
              <a
                className="font-medium text-accent"
                href={`${siteConfig.links.github}/blob/main/docs/agent-quickstart.md`}
                rel="noopener noreferrer"
                target="_blank"
              >
                docs/agent-quickstart.md
              </a>
              , and the machine-readable summary is{" "}
              <a className="font-medium text-accent" href="/llms.txt">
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
            <p className="leading-relaxed text-muted">
              Everything the MCP server can do is also a REST API: team-scoped
              routes under{" "}
              <code className="font-mono text-sm text-foreground">
                /api/teams
              </code>{" "}
              and workspace routes under{" "}
              <code className="font-mono text-sm text-foreground">
                /api/workspaces
              </code>
              , authenticated with the same{" "}
              <code className="font-mono text-sm text-foreground">Bearer</code>{" "}
              key. The machine-readable catalog is{" "}
              <a className="font-medium text-accent" href="/api/openapi">
                /api/openapi
              </a>
              .
            </p>
            <ul className="list-disc space-y-2 pl-5 leading-relaxed text-muted">
              <li>
                <strong className="text-foreground">Errors</strong> are JSON:{" "}
                <code className="font-mono text-sm text-foreground">
                  {"{ error, code, details }"}
                </code>
                . Writes that can race take an{" "}
                <code className="font-mono text-sm text-foreground">
                  If-Match
                </code>{" "}
                revision and answer 409 instead of overwriting.
              </li>
              <li>
                <strong className="text-foreground">Outbound webhooks</strong>{" "}
                sign every delivery with{" "}
                <code className="font-mono text-sm text-foreground">
                  X-Verk-Signature
                </code>{" "}
                (HMAC-SHA256 of the raw body) and retry with backoff. The event
                catalog and verification guide:{" "}
                <a
                  className="font-medium text-accent"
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
                  className="font-medium text-accent"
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
            <p className="leading-relaxed text-muted">
              A private host is a normal deployment: sign-in is required and
              data stays in your database. The operator guides live in the
              repository:
            </p>
            <ul className="list-disc space-y-2 pl-5 leading-relaxed text-muted">
              <li>
                <a
                  className="font-medium text-accent"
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
                  className="font-medium text-accent"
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
                  className="font-medium text-accent"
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
            <p className="leading-relaxed text-muted">
              Verk uses Linear vocabulary (Issues, Cycles, Projects, Triage,
              Inbox) and keyboard habits (⌘K, C to create, G then I for Inbox).
            </p>
            <ol className="list-decimal space-y-2 pl-5 leading-relaxed text-muted">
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
            <p className="text-sm leading-relaxed text-muted">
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
            <p className="leading-relaxed text-muted">
              Verk is a Progressive Web App. After you sign in and open a board
              once online, you can install it (browser install prompt, or iOS
              Share → Add to Home Screen) and keep working on issues without a
              network.
            </p>
            <ul className="list-disc space-y-2 pl-5 leading-relaxed text-muted">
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
                Conflicts use server{" "}
                <code className="font-mono text-sm text-foreground">
                  revision
                </code>{" "}
                — you choose keep mine or keep server; no silent last-write-wins
                on title/description.
              </li>
              <li>
                Set{" "}
                <code className="font-mono text-sm text-foreground">
                  NEXT_PUBLIC_PWA_OFFLINE=false
                </code>{" "}
                to disable the outbox. The service worker still builds for
                installability.
              </li>
              <li>
                Neon cold starts still apply when the outbox flushes after idle.
              </li>
            </ul>
          </DocCard>

          <DocCard eyebrow="08" title="Honest caveats">
            <ul className="list-disc space-y-2 pl-5 leading-relaxed text-muted">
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
                storage:{" "}
                <code className="font-mono text-sm text-foreground">
                  BLOB_READ_WRITE_TOKEN
                </code>{" "}
                for Vercel Blob, or{" "}
                <code className="font-mono text-sm text-foreground">
                  S3_ENDPOINT
                </code>
                ,{" "}
                <code className="font-mono text-sm text-foreground">
                  S3_ACCESS_KEY_ID
                </code>{" "}
                and{" "}
                <code className="font-mono text-sm text-foreground">
                  S3_SECRET_ACCESS_KEY
                </code>{" "}
                for an S3-compatible store such as RustFS or MinIO.
              </li>
            </ul>
          </DocCard>
        </div>
      </article>
    </div>
  );
}
