/**
 * Next compiles this file for every runtime and calls `register` in each, so anything that is
 * not needed everywhere is imported lazily inside the function that needs it (the pattern from
 * node_modules/next/dist/docs/01-app/02-guides/instrumentation.md).
 */

export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("./sentry.server.config");
  } else if (process.env.NEXT_RUNTIME === "edge") {
    await import("./sentry.edge.config");
  }
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NODE_ENV !== "production") return;

  const { deploymentHealth } = await import("@/lib/config-health");
  const { environmentIssues, environmentName } = await import("@/lib/environment");
  const { logger } = await import("@/lib/logger");
  const { recordDeploymentRevision } = await import(
    "@/lib/services/deployment-revision"
  );
  const health = deploymentHealth();

  if (health.missingRequired.length) {
    logger.error("config.missing_required_env", {
      missing: health.missingRequired,
    });
  }
  const shared = environmentIssues();

  if (shared.length) logger.warn("environment.not_isolated", { issues: shared });
  // What revision this instance serves, so it can be read back next to a request's behaviour.
  void recordDeploymentRevision();

  logger.info("server.started", {
    nodeEnv: health.nodeEnv,
    environment: environmentName(),
    integrations: health.integrations
      .filter((integration) => integration.configured)
      .map((integration) => integration.key),
  });
}

export async function onRequestError(
  err: unknown,
  request: {
    path: string;
    method: string;
    headers?: NodeJS.Dict<string | string[]>;
  },
  context: {
    routerKind: string;
    routePath: string;
    routeType: string;
  },
) {
  if (process.env.SENTRY_DSN) {
    const { captureRequestError } = await import("@sentry/nextjs");

    captureRequestError(
      err,
      { ...request, headers: request.headers ?? {} },
      context,
    );
  }
  const error = err instanceof Error ? err : new Error(String(err));
  const digest =
    typeof err === "object" && err !== null && "digest" in err
      ? String(err.digest)
      : undefined;
  const facts = {
    method: request.method,
    path: request.path,
    routePath: context.routePath,
    routeType: context.routeType,
    routerKind: context.routerKind,
    digest,
  };

  if (process.env.NEXT_RUNTIME !== "nodejs") {
    // eslint-disable-next-line no-console -- the structured logger is Node-only
    console.error(
      `[Unhandled Error] ${request.method} ${request.path}`,
      facts,
      error,
    );

    return;
  }

  const { logger } = await import("@/lib/logger");
  const { REQUEST_ID_HEADER, sanitizeRequestId } =
    await import("@/lib/request-context");
  const header = request.headers?.[REQUEST_ID_HEADER];

  logger.error(
    "request.unhandled_error",
    {
      ...facts,
      requestId: sanitizeRequestId(
        typeof header === "string" ? header : header?.[0],
      ),
    },
    error,
  );
}
