#!/usr/bin/env bun
/**
 * Knowledge + agent-context load rehearsal. Drives concurrent traffic against an
 * existing deployment and reports per-surface p50/p95 — the one-off counterpart
 * to scripts/performance-gate.mts for capacity planning (large spaces, deep
 * trees, big search indexes, concurrent context builds).
 *
 *   PERF_BASE_URL=https://verk.example \
 *   PERF_TEAM_ID=team_x PERF_API_KEY=verk_… \
 *   PERF_SERVICE_ACCOUNT_TOKEN=vksa_… PERF_WORKSPACE_ID=ws_x PERF_PAGE_ID=page_x \
 *   PERF_ISSUE_ID=issue_x PERF_SAMPLES=200 PERF_CONCURRENCY=10 \
 *   bun scripts/knowledge-load.mts
 *
 * Dataset note: point this at an environment whose data already has the shape you
 * are rehearsing (page counts, tree depth, index size) — this script measures, it
 * does not seed. Context builds are throttled 10/min per caller, so that surface
 * always runs at ≤10 samples.
 */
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
const samples = Math.max(10, Number(process.env.PERF_SAMPLES ?? 200));
const concurrency = Math.max(1, Number(process.env.PERF_CONCURRENCY ?? 10));
const headers = { Authorization: `Bearer ${token}` };
const serviceToken = process.env.PERF_SERVICE_ACCOUNT_TOKEN;
const saHeaders = serviceToken
  ? { Authorization: `Bearer ${serviceToken}` }
  : null;
const results = [];

if (saHeaders && process.env.PERF_WORKSPACE_ID && process.env.PERF_PAGE_ID) {
  results.push(
    await measureEndpoint({
      name: "knowledge page read (load)",
      url: `${baseUrl}/api/workspaces/${process.env.PERF_WORKSPACE_ID}/knowledge/pages/${process.env.PERF_PAGE_ID}`,
      headers: saHeaders,
      samples,
      concurrency,
      thresholdMs: 500,
    }),
    await measureEndpoint({
      name: "knowledge search (load)",
      url: `${baseUrl}/api/workspaces/${process.env.PERF_WORKSPACE_ID}/knowledge/search?q=load`,
      headers: saHeaders,
      samples,
      concurrency,
      thresholdMs: 500,
    }),
  );
}
if (process.env.PERF_ISSUE_ID) {
  results.push(
    await measureEndpoint({
      name: "context generation (load)",
      url: `${baseUrl}/api/teams/${teamId}/agent/context`,
      headers: { ...headers, "content-type": "application/json" },
      method: "POST",
      body: JSON.stringify({ kind: "issue", targetId: process.env.PERF_ISSUE_ID }),
      samples: Math.min(samples, 10),
      concurrency: 1,
      thresholdMs: 2_000,
    }),
  );
}

process.stdout.write(
  `${JSON.stringify({ baseUrl, samples, concurrency, results }, null, 2)}\n`,
);
if (results.some((result) => !result.passed)) process.exitCode = 1;