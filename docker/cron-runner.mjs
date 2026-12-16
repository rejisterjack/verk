/**
 * Cron scheduler for a containerised Verk — the `cron` service in compose.yaml.
 *
 * Run as `node docker/cron-runner.mjs` (the module is also imported by its test,
 * so it carries no shebang).
 *
 * On Vercel, Cron drains the cron routes; here a sidecar does it with the same
 * bearer and the schedules docs/deployment.md describes:
 *
 *   /api/cron/jobs     every 5 minutes — due background jobs and webhook retries
 *   /api/cron/cycles   daily at 06:00 UTC — cycle rollover, snapshots, maintenance
 *
 * /api/cron/demo-reset is deliberately not scheduled: DEMO_MODE belongs to the
 * public demo host, never to a private container.
 *
 *   VERK_BASE_URL   where the app answers (default http://localhost:23817)
 *   CRON_SECRET     the bearer the cron routes require; without it they answer 404
 */
import { pathToFileURL } from "node:url";

const JOBS_INTERVAL_MS = 5 * 60_000;
/** The hour vercel.json schedules the daily route at. */
const CYCLES_HOUR_UTC = 6;
const APP_WAIT_MS = 5 * 60_000;
const REQUEST_TIMEOUT_MS = 45_000;
const TICK_MS = 15_000;

const ROUTES = {
  jobs: "/api/cron/jobs",
  cycles: "/api/cron/cycles",
};

const baseUrl = (process.env.VERK_BASE_URL ?? "http://localhost:23817").replace(
  /\/+$/,
  "",
);
const secret = process.env.CRON_SECRET;

function utcDay(now) {
  return now.toISOString().slice(0, 10);
}

/**
 * What should run at `now`, given when each route last ran.
 * Pure — tests/unit/docker-cron.test.ts.
 */
export function dueRoutes(now, state) {
  const due = [];

  if (now.getTime() - state.lastJobsAt >= JOBS_INTERVAL_MS) due.push("jobs");

  // Once per UTC day, at or after 06:00, so a scheduler that starts late in the
  // day still runs the daily maintenance.
  const sixUtc = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
    CYCLES_HOUR_UTC,
  );

  if (now.getTime() >= sixUtc && state.lastCyclesDay !== utcDay(now)) {
    due.push("cycles");
  }

  return due;
}

/** One JSON object per line, level and time first — the shape of lib/logger.ts. */
function log(level, event, fields = {}) {
  console.log(
    JSON.stringify({ level, time: new Date().toISOString(), event, ...fields }),
  );
}

async function drain(route) {
  const response = await fetch(`${baseUrl}${route}`, {
    headers: { authorization: `Bearer ${secret}` },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!response.ok) throw new Error(`${route} answered ${response.status}`);

  return response.json();
}

async function tick(state) {
  if (state.busy) return;

  state.busy = true;
  try {
    for (const name of dueRoutes(new Date(), state)) {
      if (name === "jobs") state.lastJobsAt = Date.now();
      else state.lastCyclesDay = utcDay(new Date());

      try {
        const result = await drain(ROUTES[name]);

        log("info", `cron.${name}.ok`, { route: ROUTES[name], result });
      } catch (error) {
        log("error", `cron.${name}.failed`, {
          route: ROUTES[name],
          error: String(error?.message ?? error),
        });
      }
    }
  } finally {
    state.busy = false;
  }
}

/** The app may still be starting; nothing can be drained before it answers. */
async function waitForApp() {
  const deadline = Date.now() + APP_WAIT_MS;
  let announced = false;

  for (;;) {
    try {
      const response = await fetch(`${baseUrl}/api/health`, {
        signal: AbortSignal.timeout(5_000),
      });

      if (response.ok) return;
    } catch {
      // Not up yet.
    }

    if (!announced) {
      log("info", "cron.waiting_for_app", { url: baseUrl });
      announced = true;
    }
    if (Date.now() >= deadline) {
      log("error", "cron.app_unreachable", { url: baseUrl });
      process.exit(1);
    }
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }
}

async function main() {
  if (!secret) {
    log("error", "cron.no_secret", {
      hint: "CRON_SECRET is required: without it the cron routes answer 404",
    });
    process.exit(1);
  }

  await waitForApp();
  log("info", "cron.started", {
    url: baseUrl,
    jobsEverySeconds: JOBS_INTERVAL_MS / 1000,
    cyclesHourUtc: CYCLES_HOUR_UTC,
  });

  const state = { lastJobsAt: 0, lastCyclesDay: "", busy: false };

  await tick(state);
  setInterval(() => void tick(state), TICK_MS);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  await main();
}
