import { request, type FullConfig } from "@playwright/test";

export default async function globalSetup(config: FullConfig) {
  const baseURL = config.projects[0]?.use.baseURL;
  if (typeof baseURL !== "string") throw new Error("Playwright baseURL is required");

  const api = await request.newContext({ baseURL });
  try {
    const health = await api.get("/api/health");
    if (!health.ok()) throw new Error(`Health check failed: ${health.status()}`);

    const me = await api.get("/api/auth/me");
    if (me.status() !== 401) {
      throw new Error(`Expected an empty unauthenticated database, got ${me.status()}`);
    }
  } finally {
    await api.dispose();
  }
}
