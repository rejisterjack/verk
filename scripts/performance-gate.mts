import { measureEndpoint } from "../lib/performance-gate";

const baseUrl = (process.env.PERF_BASE_URL ?? "http://localhost:3000").replace(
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

process.stdout.write(`${JSON.stringify({ baseUrl, results }, null, 2)}\n`);
if (results.some((result) => !result.passed)) process.exitCode = 1;
