import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

import { openApiDocument } from "@/lib/openapi";

/**
 * Routes deliberately outside the bearer-key REST surface. Every entry needs a
 * reason; a reason that no longer holds means the route should be documented
 * instead. The test also fails when an allowlisted file disappears.
 */
const INTERNAL_ROUTES: Record<string, string> = {
  "app/api/auth/[...nextauth]/route.ts": "Auth.js-managed handlers",
  "app/api/auth/password/route.ts": "browser form sign-in (redirect responses)",
  "app/api/auth/saml/acs/route.ts": "IdP handshake; README SAML section",
  "app/api/auth/saml/complete/route.ts": "IdP handshake; README SAML section",
  "app/api/auth/saml/login/route.ts": "IdP handshake; README SAML section",
  "app/api/auth/saml/metadata/route.ts": "IdP handshake; README SAML section",
  "app/api/cron/cycles/route.ts":
    "operator cron surface (CRON_SECRET); docs/deployment.md",
  "app/api/cron/demo-reset/route.ts": "operator cron surface; demo host only",
  "app/api/cron/jobs/route.ts":
    "operator cron surface (CRON_SECRET); docs/deployment.md",
  "app/api/demo/reset/route.ts": "demo host only",
  "app/api/github/webhook/route.ts":
    "inbound provider webhook (HMAC); README GitHub section",
  "app/api/gitlab/webhook/route.ts":
    "inbound provider webhook; README GitLab section",
  "app/api/mcp/route.ts":
    "MCP protocol endpoint; docs/agent-quickstart.md and /llms.txt",
  "app/api/mcp/teams/[teamId]/route.ts":
    "MCP protocol endpoint; docs/agent-quickstart.md",
  "app/api/openapi/route.ts": "serves this document",
  "app/api/scim/Groups/[id]/route.ts": "RFC 7644 surface; README SCIM section",
  "app/api/scim/Groups/route.ts": "RFC 7644 surface; README SCIM section",
  "app/api/scim/ResourceTypes/route.ts":
    "RFC 7644 surface; README SCIM section",
  "app/api/scim/ServiceProviderConfig/route.ts":
    "RFC 7644 surface; README SCIM section",
  "app/api/scim/Users/[id]/route.ts": "RFC 7644 surface; README SCIM section",
  "app/api/scim/Users/route.ts": "RFC 7644 surface; README SCIM section",
  "app/api/slack/command/route.ts": "Slack protocol; README Slack section",
  "app/api/slack/events/route.ts": "Slack protocol; README Slack section",
  "app/api/slack/interactivity/route.ts":
    "Slack protocol; README Slack section",
};

function walk(dir: string): string[] {
  const out: string[] = [];

  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);

    if (statSync(full).isDirectory()) out.push(...walk(full));
    // Forward slashes on every platform: the allowlist and the OpenAPI paths use
    // them, and Windows' `relative()` would otherwise return backslashes.
    else if (entry === "route.ts")
      out.push(relative(process.cwd(), full).split("\\").join("/"));
  }

  return out.sort();
}

/** app/api/teams/[teamId]/issues/route.ts -> /api/teams/{teamId}/issues */
function toPath(routeFile: string): string {
  return (
    "/" +
    routeFile
      .replace(/^app\//, "")
      .replace(/\/route\.ts$/, "")
      .replace(/\[[^\]]+\]/g, (m) => `{${m.slice(1, -1)}}`)
  );
}

function exportedMethods(source: string): string[] {
  const found = [
    ...source.matchAll(
      /export\s+(?:async\s+)?function\s+(GET|POST|PATCH|PUT|DELETE)\b/g,
    ),
  ];

  return [...new Set(found.map((m) => m[1].toLowerCase()))];
}

describe("OpenAPI coverage", () => {
  const routes = walk(join(process.cwd(), "app", "api"));
  const files = new Set(routes);
  const paths = openApiDocument.paths as Record<
    string,
    Record<string, unknown>
  >;

  it("every public route appears in the OpenAPI document, method for method", () => {
    const missing: string[] = [];

    for (const route of routes) {
      if (INTERNAL_ROUTES[route]) continue;
      const path = toPath(route);
      const item = paths[path];

      if (!item) {
        missing.push(`${route} -> ${path} (path missing)`);
        continue;
      }
      for (const method of exportedMethods(readFileSync(route, "utf8"))) {
        if (!item[method])
          missing.push(`${route}: ${method.toUpperCase()} missing on ${path}`);
      }
    }

    expect(missing).toEqual([]);
  });

  it("every allowlisted route still exists (no stale exceptions)", () => {
    expect(
      Object.keys(INTERNAL_ROUTES).filter((route) => !files.has(route)),
    ).toEqual([]);
  });

  it("every documented path maps back to a real route file", () => {
    const stale: string[] = [];

    for (const path of Object.keys(paths)) {
      const file =
        "app" +
        path.replace(/\{[^}]+\}/g, (m) => `[${m.slice(1, -1)}]`) +
        "/route.ts";

      if (!files.has(file)) stale.push(`${path} -> ${file}`);
    }

    expect(stale).toEqual([]);
  });

  it("operation ids stay unique", () => {
    const ids: string[] = [];

    for (const item of Object.values(paths)) {
      for (const [key, operation] of Object.entries(item)) {
        if (["get", "post", "patch", "put", "delete"].includes(key)) {
          const operationId = (operation as { operationId?: string })
            .operationId;

          if (operationId) ids.push(operationId);
        }
      }
    }

    expect(new Set(ids).size).toBe(ids.length);
  });
});
