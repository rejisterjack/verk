# syntax=docker/dockerfile:1

FROM oven/bun:1.4.5-slim AS bun

FROM node:22-bookworm-slim AS base
ENV NEXT_TELEMETRY_DISABLED=1
RUN groupadd --gid 1001 nodejs \
 && useradd --uid 1001 --gid nodejs --home-dir /app --no-create-home --shell /usr/sbin/nologin nextjs

FROM base AS toolchain
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
RUN ln -s /usr/local/bin/bun /usr/local/bin/bunx \
 && apt-get update \
 && apt-get install -y --no-install-recommends openssl \
 && rm -rf /var/lib/apt/lists/*

FROM toolchain AS deps
WORKDIR /app
COPY package.json bun.lock prisma.config.ts ./
COPY prisma ./prisma
RUN --mount=type=cache,target=/root/.bun/install/cache \
    bun install --frozen-lockfile

FROM deps AS build
ENV VERK_OUTPUT=standalone \
    AUTH_URL=http://localhost:23817 \
    AUTH_SECRET=build-time-placeholder-not-a-secret \
    NEXT_PUBLIC_VERK_COLLABORATION_URL="" \
    NEXT_PUBLIC_CLARITY_PROJECT_ID="" \
    NEXT_PUBLIC_SENTRY_DSN="" \
    NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE=""
COPY . .
RUN --mount=type=cache,target=/app/.next/cache \
    node node_modules/next/dist/bin/next build --webpack

FROM node:22-trixie-slim AS tools-deps
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
RUN groupadd --gid 1001 nodejs \
 && useradd --uid 1001 --gid nodejs --home-dir /app --no-create-home --shell /usr/sbin/nologin nextjs \
 && ln -s /usr/local/bin/bun /usr/local/bin/bunx \
 && apt-get update \
 && apt-get install -y --no-install-recommends openssl postgresql-client-17 \
 && rm -rf /var/lib/apt/lists/* \
 && install -d -m 0700 -o nextjs -g nodejs /backups
WORKDIR /app
COPY package.json bun.lock prisma.config.ts ./
COPY prisma ./prisma
RUN --mount=type=cache,target=/root/.bun/install/cache \
    bun install --production --frozen-lockfile \
 && node node_modules/prisma/build/index.js generate \
 && rm -rf node_modules/next node_modules/@next node_modules/@sentry node_modules/sentry node_modules/typescript

FROM tools-deps AS tools
ENV NODE_ENV=production \
    PORT=23817
LABEL org.opencontainers.image.source="https://github.com/rejisterjack/verk" \
      org.opencontainers.image.description="Verk tools — migrations, doctor and the collaboration server"
COPY . .
USER nextjs
ENTRYPOINT ["node", "docker/init.mjs"]
CMD ["init"]

FROM base AS runtime
ENV NODE_ENV=production \
    PORT=23817 \
    HOSTNAME=0.0.0.0
WORKDIR /app
LABEL org.opencontainers.image.source="https://github.com/rejisterjack/verk" \
      org.opencontainers.image.description="Verk — a project management tracker (Next.js + Postgres with pgvector)"
COPY --from=build --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=build --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=build --chown=nextjs:nodejs /app/public ./public
COPY --from=build --chown=nextjs:nodejs /app/docker/cron-runner.mjs ./docker/cron-runner.mjs
RUN mkdir -p .next/cache && chown nextjs:nodejs .next/cache
USER nextjs
EXPOSE 23817
CMD ["node", "server.js"]
