import * as Sentry from "@sentry/nextjs";

const dsn = process.env.SENTRY_DSN;
const defaultRate = process.env.NODE_ENV === "production" ? 0.1 : 0;
const configuredRate = Number(
  process.env.SENTRY_TRACES_SAMPLE_RATE ?? defaultRate,
);

Sentry.init({
  dsn,
  enabled: Boolean(dsn),
  environment: process.env.VERCEL_ENV ?? process.env.NODE_ENV,
  release: process.env.VERCEL_GIT_COMMIT_SHA,
  tracesSampleRate: Number.isFinite(configuredRate)
    ? Math.min(1, Math.max(0, configuredRate))
    : defaultRate,
});
