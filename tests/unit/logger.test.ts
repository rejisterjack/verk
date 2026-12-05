import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { formatLogLine, logger, sanitizeValue, shouldLog } from "@/lib/logger";
import { runWithContext, sanitizeRequestId } from "@/lib/request-context";

describe("structured logger", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("writes one JSON line with level, time, event and the context ids", () => {
    const line = runWithContext({ requestId: "req-1", jobId: "job-2" }, () =>
      formatLogLine("info", "job.started", { kind: "maintenance.daily" }),
    );
    const parsed = JSON.parse(line);

    expect(parsed).toMatchObject({
      level: "info",
      event: "job.started",
      requestId: "req-1",
      jobId: "job-2",
      kind: "maintenance.daily",
    });
    expect(typeof parsed.time).toBe("string");
    expect(line).not.toContain("\n");
  });

  it("redacts secrets by key, bounds long values and flattens errors", () => {
    const line = formatLogLine("error", "webhook.delivery", {
      url: "https://example.com/hook",
      SLACK_BOT_TOKEN: "xoxb-secret",
      nested: { apiKey: "hidden", attempts: 3, rows: new Array(80).fill(1) },
      body: "x".repeat(5000),
    });

    expect(line).not.toContain("xoxb-secret");
    expect(line).not.toContain("hidden");
    const parsed = JSON.parse(line);

    expect(parsed.SLACK_BOT_TOKEN).toBe("[redacted]");
    expect(parsed.nested.apiKey).toBe("[redacted]");
    expect(parsed.nested.attempts).toBe(3);
    expect(parsed.nested.rows).toHaveLength(50);
    expect(parsed.body).toHaveLength(2001);
    expect(parsed.url).toBe("https://example.com/hook");
  });

  it("serializes an error with name, message and a bounded stack", () => {
    const parsed = JSON.parse(
      formatLogLine("error", "boom", {}, new Error("receiver down")),
    );

    expect(parsed.error).toMatchObject({
      name: "Error",
      message: "receiver down",
    });
    expect(parsed.error.stack).toContain("receiver down");
    expect(sanitizeValue(new Error("x"))).toMatchObject({
      name: "Error",
      message: "x",
    });
  });

  it("writes errors to the console as one JSON line and honours LOG_LEVEL", () => {
    vi.stubEnv("LOG_LEVEL", "error");
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    expect(shouldLog("warn")).toBe(false);
    expect(shouldLog("error")).toBe(true);

    logger.error("thing.failed", { id: "a" }, new Error("nope"));
    logger.warn("thing.slow");

    expect(error).toHaveBeenCalledTimes(1);
    expect(JSON.parse(error.mock.calls[0][0])).toMatchObject({
      level: "error",
      event: "thing.failed",
      id: "a",
      error: { message: "nope" },
    });
    expect(warn).not.toHaveBeenCalled();
  });

  it("is quiet under vitest unless LOG_LEVEL is set", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    expect(process.env.NODE_ENV).toBe("test");
    expect(shouldLog("error")).toBe(false);
    logger.error("noisy", {}, new Error("hidden in tests"));
    expect(error).not.toHaveBeenCalled();
  });
});

describe("request context", () => {
  it("merges nested contexts and falls back to an empty one", async () => {
    const outer = runWithContext({ requestId: "req-1" }, async () => {
      const inner = runWithContext({ jobId: "job-9" }, () => 42);

      return { inner: await inner };
    });

    expect(await outer).toEqual({ inner: 42 });

    const seen: unknown[] = [];

    await runWithContext({ requestId: "req-2" }, async () => {
      seen.push(
        runWithContext({ eventId: "evt-1" }, () =>
          formatLogLine("debug", "probe"),
        ),
      );
    });
    const parsed = JSON.parse(String(seen[0]));

    expect(parsed.requestId).toBe("req-2");
    expect(parsed.eventId).toBe("evt-1");
  });

  it("keeps only well-formed incoming request ids", () => {
    expect(sanitizeRequestId("req-12345678")).toBe("req-12345678");
    expect(sanitizeRequestId("  018f3c2a-9c6b-7d1e-8a2b-3c4d5e6f7a8b  ")).toBe(
      "018f3c2a-9c6b-7d1e-8a2b-3c4d5e6f7a8b",
    );
    expect(sanitizeRequestId("short")).toBeUndefined();
    expect(sanitizeRequestId("has spaces")).toBeUndefined();
    expect(sanitizeRequestId("<script>alert(1)</script>")).toBeUndefined();
    expect(sanitizeRequestId("x".repeat(200))).toBeUndefined();
    expect(sanitizeRequestId(null)).toBeUndefined();
  });
});
