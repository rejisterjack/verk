import { afterEach, describe, expect, it, vi } from "vitest";

import {
  MCP_PER_IP_PER_MINUTE,
  MCP_PER_KEY_PER_MINUTE,
  mcpLimits,
  mcpTooManyRequests,
} from "@/lib/rate-limit";

describe("MCP rate limits", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("gives a key a budget a team of agents can work in", () => {
    vi.stubEnv("MCP_RATE_LIMIT_PER_KEY", "");
    vi.stubEnv("MCP_RATE_LIMIT_PER_IP", "");

    expect(mcpLimits()).toEqual({
      perIp: MCP_PER_IP_PER_MINUTE,
      perKey: MCP_PER_KEY_PER_MINUTE,
    });
    // The address bucket is a flood guard, not the budget: well above one key's.
    expect(MCP_PER_IP_PER_MINUTE).toBeGreaterThan(MCP_PER_KEY_PER_MINUTE * 2);
  });

  it("takes both budgets from the environment, and ignores nonsense", () => {
    vi.stubEnv("MCP_RATE_LIMIT_PER_KEY", "60");
    vi.stubEnv("MCP_RATE_LIMIT_PER_IP", "0");

    expect(mcpLimits()).toEqual({ perIp: MCP_PER_IP_PER_MINUTE, perKey: 60 });
  });

  it("tells a throttled caller when to come back", async () => {
    const response = mcpTooManyRequests("key");

    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe("60");
    expect(await response.json()).toMatchObject({
      code: "RATE_LIMITED",
      retryAfterSeconds: 60,
    });
  });
});
