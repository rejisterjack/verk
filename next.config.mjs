import { spawnSync } from "node:child_process";

import withSerwistInit from "@serwist/next";
import { withSentryConfig } from "@sentry/nextjs/config";

import { buildSecurityHeaders } from "./lib/security-headers.mjs";

const revision =
  spawnSync("git", ["rev-parse", "HEAD"], {
    encoding: "utf-8",
  }).stdout?.trim() || crypto.randomUUID();

const withSerwist = withSerwistInit({
  swSrc: "app/sw.ts",
  swDest: "public/sw.js",
  disable: process.env.NODE_ENV === "development",
  additionalPrecacheEntries: [{ url: "/~offline", revision }],
});

const isDev = process.env.NODE_ENV === "development";

/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  // The dev-tools badge sits over the sidebar's Settings row at this viewport,
  // so keep it off during development (errors still surface as the full overlay).
  devIndicators: false,
  // The container image runs Next.js's standalone server (docs/docker.md): only
  // the traced output ships. Builds without this flag — Vercel, CI — are unchanged.
  ...(process.env.VERK_OUTPUT === "standalone" ? { output: "standalone" } : {}),
  turbopack: { root: import.meta.dirname },
  experimental: {
    agentUpgrade: "security",
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: buildSecurityHeaders(isDev),
      },
    ];
  },
};

export default withSentryConfig(withSerwist(nextConfig), {
  silent: !process.env.CI,
  widenClientFileUpload: true,
  disableLogger: true,
  sourcemaps: {
    disable: !process.env.SENTRY_AUTH_TOKEN,
  },
});
