import { measureEndpoint } from "../lib/performance-gate";

const baseUrl = (process.env.PERF_BASE_URL ?? "http://localhost:23817").replace(
  /\/$/,
  "",
);
const teamId = process.env.PERF_TEAM_ID;
const token = process.env.PERF_API_KEY;

if (!teamId || !token) {
  throw new Error("PERF_TEAM_ID and PERF_API_KEY are required");
}
const headers = { Authorization: `Bearer ${token}` };
const samples = Math.max(10, Number(process.env.PERF_SAMPLES ?? 50));
const concurrency = Math.max(1, Number(process.env.PERF_CONCURRENCY ?? 5));
const thresholdMs = Math.max(50, Number(process.env.PERF_P95_MS ?? 750));
const cases = [
  ["issues", `/api/teams/${teamId}/issues?take=100`],
  ["search", `/api/teams/${teamId}/search?q=issue`],
  ["analytics", `/api/teams/${teamId}/analytics?days=30`],
] as const;
const results = [];

for (const [name, path] of cases) {
  const url = `${baseUrl}${path}`;
  const warmup = await fetch(url, { headers });

  if (!warmup.ok) {
    throw new Error(`${name} warm-up failed with HTTP ${warmup.status}`);
  }
  await warmup.arrayBuffer();
  results.push(
    await measureEndpoint({
      name,
      url,
      headers,
      samples,
      concurrency,
      thresholdMs,
    }),
  );
}

// ---- Knowledge + agent-control-plane gates (optional; run when ids are set) ------
// Targets from the spec: page read < 500ms, knowledge search < 500ms, phase detail
// < 500ms, context generation < 2s. Workspace knowledge routes authenticate service
// accounts, so those gates need PERF_SERVICE_ACCOUNT_TOKEN (Bearer vksa_…); the
// context gate accepts the team API key but is throttled 10/min per caller, so its
// sample count is capped at 10. Session-only surfaces (page saves) are covered by
// the load rehearsal (scripts/knowledge-load.mts) with a real browser session.

const serviceToken = process.env.PERF_SERVICE_ACCOUNT_TOKEN;
const saHeaders = serviceToken
  ? { Authorization: `Bearer ${serviceToken}` }
  : null;
const workspaceId = process.env.PERF_WORKSPACE_ID;
const pageId = process.env.PERF_PAGE_ID;
const phaseId = process.env.PERF_PHASE_ID;
const issueId = process.env.PERF_ISSUE_ID;

if (saHeaders && workspaceId && pageId) {
  results.push(
    await measureEndpoint({
      name: "knowledge page read",
      url: `${baseUrl}/api/workspaces/${workspaceId}/knowledge/pages/${pageId}`,
      headers: saHeaders,
      samples,
      concurrency,
      thresholdMs: 500,
    }),
    await measureEndpoint({
      name: "knowledge search",
      url: `${baseUrl}/api/workspaces/${workspaceId}/knowledge/search?q=perf`,
      headers: saHeaders,
      samples,
      concurrency,
      thresholdMs: 500,
    }),
  );
}
if (phaseId) {
  results.push(
    await measureEndpoint({
      name: "phase detail",
      url: `${baseUrl}/api/teams/${teamId}/projects/x/phases/${phaseId}`,
      headers,
      samples,
      concurrency,
      thresholdMs: 500,
    }),
  );
}
if (issueId) {
  results.push(
    await measureEndpoint({
      name: "context generation",
      url: `${baseUrl}/api/teams/${teamId}/agent/context`,
      headers: { ...headers, "content-type": "application/json" },
      method: "POST",
      body: JSON.stringify({ kind: "issue", targetId: issueId }),
      samples: Math.min(samples, 10),
      concurrency: 1,
      thresholdMs: 2_000,
    }),
  );
}

process.stdout.write(`${JSON.stringify({ baseUrl, results }, null, 2)}\n`);
if (results.some((result) => !result.passed)) process.exitCode = 1;
