import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Docs drift is a bug (see CONTRIBUTING.md). This suite pins the facts that
 * have drifted before — the MCP tool count, the MCP request budgets, env-var
 * coverage, and relative links — to the code that defines them, so a change
 * that forgets the docs fails the normal unit gate.
 */

const ROOT = process.cwd();

function read(rel: string): string {
  return readFileSync(join(ROOT, rel), "utf8");
}

function walk(dir: string, filter: (file: string) => boolean): string[] {
  const out: string[] = [];

  for (const entry of readdirSync(dir)) {
    // Never descend into dependencies or build output. The link check used to
    // read every file under node_modules and filter afterwards, which took
    // several seconds and timed out whenever the machine was busy.
    if (entry === "node_modules" || entry === ".git" || entry === ".next")
      continue;

    const full = join(dir, entry);

    if (statSync(full).isDirectory()) out.push(...walk(full, filter));
    // Forward slashes on every platform: the checks below compare against
    // "node_modules/", "docs/..." and the index's own links, and Windows'
    // `relative()` would otherwise return backslashes and match none of them.
    else if (filter(full)) out.push(relative(ROOT, full).split("\\").join("/"));
  }

  return out.sort();
}

describe("docs freshness", () => {
  it("the documented MCP tool count matches the pinned tool surface", () => {
    const pinned = /toHaveLength\((\d+)\)/.exec(
      read("tests/unit/mcp-tools.test.ts"),
    )?.[1];

    expect(pinned).toBeTruthy();
    expect(read("README.md")).toContain(`Tools (${pinned}):`);
    expect(read(".agents/skills/verk/references/mcp-operations.md")).toContain(
      `server has ${pinned} tools`,
    );
    expect(read("app/(marketing)/docs/page.tsx")).toContain(
      `${pinned} tools in five parts`,
    );
  });

  it("the documented MCP request budgets match lib/rate-limit.ts", () => {
    const limits = read("lib/rate-limit.ts");
    const perKey = /MCP_PER_KEY_PER_MINUTE = (\d+)/.exec(limits)?.[1];
    const perIp = /MCP_PER_IP_PER_MINUTE = (\d+)/.exec(limits)?.[1];

    expect(perKey).toBeTruthy();
    expect(perIp).toBeTruthy();
    for (const doc of [
      "README.md",
      ".agents/skills/verk/references/mcp-operations.md",
    ]) {
      expect(read(doc)).toContain(
        `${perKey} requests per minute per key and ${perIp} per client IP`,
      );
    }
    expect(read("lib/agent-docs.ts")).toContain(`${perKey} a minute`);
    expect(read("lib/agent-docs.ts")).toContain(`${perIp} a minute`);
    expect(read("docs/agent-quickstart.md")).toContain(
      `${perKey} a minute per key`,
    );
  });

  it("every runtime env var the code reads is documented in .env.example", () => {
    // Platform-provided, build-time-only, or documented where they are used
    // (docs/performance.md for PERF_*). Everything else belongs in .env.example.
    const exceptions = new Set([
      "NODE_ENV",
      "NEXT_RUNTIME",
      "NEXT_PUBLIC_VERCEL_ENV",
      "VERCEL_ENV",
      "VERCEL_GIT_COMMIT_SHA",
      "VERCEL",
      "CI",
      "SENTRY_AUTH_TOKEN", // build-time sourcemap upload
      "VERK_OUTPUT", // build-time: standalone output for the container image (docker/Dockerfile)
    ]);
    const sourceFiles = [
      ...walk(join(ROOT, "app"), (f) => /\.tsx?$/.test(f)),
      ...walk(
        join(ROOT, "lib"),
        (f) => /\.ts$/.test(f) && !f.includes("lib/generated"),
      ),
      ...walk(join(ROOT, "scripts"), (f) => /\.mts?$/.test(f)),
      ...[
        "proxy.ts",
        "instrumentation.ts",
        "instrumentation-client.ts",
        "next.config.mjs",
        "sentry.server.config.ts",
        "sentry.edge.config.ts",
        "prisma.config.ts",
      ].map((f) => join(ROOT, f)),
    ];
    const used = new Set<string>();
    const pattern =
      /(process\.env\.([A-Z0-9_]+)|trimmedEnv\("([A-Z0-9_]+)"\)|envLimit\("([A-Z0-9_]+)"|env\("([A-Z0-9_]+)"\))/g;

    for (const file of sourceFiles) {
      if (!existsSync(file)) continue;
      const source = readFileSync(file, "utf8");

      for (const match of source.matchAll(pattern)) {
        const name = match[2] ?? match[3] ?? match[4] ?? match[5];

        if (name) used.add(name);
      }
    }

    const envExample = read(".env.example");
    const missing = [...used].filter(
      (name) =>
        !envExample.includes(`${name}=`) &&
        !exceptions.has(name) &&
        !name.startsWith("PERF_"),
    );

    expect(missing).toEqual([]);
  });

  it("every relative link in the documentation resolves", () => {
    // Historical process records keep their original links; fixtures are not docs.
    const docs = walk(ROOT, (f) => {
      const rel = relative(ROOT, f).split("\\").join("/");

      return (
        f.endsWith(".md") &&
        !rel.startsWith("node_modules/") &&
        !rel.startsWith("backups/") &&
        !rel.startsWith("tests/") &&
        !rel.startsWith("docs/process/plans/") &&
        rel !== "docs/process/ship-report.md"
      );
    });
    const broken: string[] = [];

    for (const doc of docs) {
      // Code blocks and inline code show Markdown syntax as examples — a `](…)`
      // in there is documentation, not a link.
      const source = read(doc)
        .replace(/```[\s\S]*?```/g, "")
        .replace(/`[^`\n]*`/g, "");

      for (const match of source.matchAll(/\]\(([^)]+)\)/g)) {
        const link = match[1];

        if (/^(https?:|mailto:|javascript:|#|<)/.test(link)) continue;
        const target = join(dirname(join(ROOT, doc)), link.split("#")[0]);

        if (!existsSync(target)) broken.push(`${doc} -> ${link}`);
      }
    }

    expect(broken).toEqual([]);
  });

  it("every doc under docs/ is reachable from the index", () => {
    const index =
      read("docs/README.md") +
      read("docs/process/README.md") +
      read("docs/decisions/README.md");
    const unindexed = walk(join(ROOT, "docs"), (f) => f.endsWith(".md")).filter(
      (doc) => {
        const rel = doc.replace(/^docs\//, "");

        return (
          rel !== "README.md" &&
          rel !== "process/README.md" &&
          !rel.startsWith("process/plans/") &&
          !index.includes(rel) &&
          !index.includes(rel.replace(/^(process|decisions)\//, ""))
        );
      },
    );

    expect(unindexed).toEqual([]);
  });
});
