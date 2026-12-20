/**
 * The four environments the work runs in: development, integration, staging and production.
 * Each keeps its own secrets, storage, queues, OAuth callbacks and provider endpoints; the
 * name only tells the app which one it is serving, so nothing has to be guessed from a host.
 */
export const ENVIRONMENTS = [
  "development",
  "integration",
  "staging",
  "production",
] as const;

export type Environment = (typeof ENVIRONMENTS)[number];

/** The environment this process serves. An unnamed production build is production. */
export function environmentName(
  env: NodeJS.ProcessEnv = process.env,
): Environment {
  const named = env.VERK_ENV;

  if (named && (ENVIRONMENTS as readonly string[]).includes(named))
    return named as Environment;
  return env.NODE_ENV === "production" ? "production" : "development";
}

/** The local origin every script, test and the development server default to. */
export const LOCAL_ORIGIN = "http://localhost:23817";

/**
 * Where two environments could be sharing something they must not: the name is missing where
 * it matters, or an origin built for a laptop is served anywhere else. Names only, never values.
 */
export function environmentIssues(
  env: NodeJS.ProcessEnv = process.env,
): string[] {
  const issues: string[] = [];
  const name = environmentName(env);

  if (!env.VERK_ENV && env.NODE_ENV === "production")
    issues.push("VERK_ENV is not set, so the environment is assumed to be production");
  if (name !== "development") {
    const origin = (env.AUTH_URL ?? "").replace(/\/$/, "");

    if (origin === LOCAL_ORIGIN)
      issues.push("AUTH_URL is the local development origin outside development");
    if (/^(https?:\/\/)?(localhost|127\.0\.0\.1)(:|\/|$)/.test(env.DATABASE_URL ?? ""))
      issues.push("DATABASE_URL points at a local database outside development");
  }
  return issues;
}
