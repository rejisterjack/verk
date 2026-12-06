import * as Sentry from "@sentry/nextjs";

const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
const defaultRate = process.env.NODE_ENV === "production" ? 0.1 : 0;
const configuredRate = Number(
  process.env.NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE ?? defaultRate,
);

Sentry.init({
  dsn,
  enabled: Boolean(dsn),
  environment: process.env.NEXT_PUBLIC_VERCEL_ENV ?? process.env.NODE_ENV,
  tracesSampleRate: Number.isFinite(configuredRate)
    ? Math.min(1, Math.max(0, configuredRate))
    : defaultRate,
});

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
