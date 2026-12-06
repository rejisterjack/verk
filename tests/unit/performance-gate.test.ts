import { describe, expect, it, vi } from "vitest";

import { measureEndpoint, percentile } from "@/lib/performance-gate";

describe("performance gate", () => {
  it("calculates nearest-rank percentiles", () => {
    expect(percentile([5, 1, 4, 2, 3], 0.5)).toBe(3);
    expect(percentile([5, 1, 4, 2, 3], 0.95)).toBe(5);
    expect(percentile([], 0.95)).toBe(0);
  });

  it("fails on HTTP errors even when latency is low", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValue(new Response("no", { status: 500 }));
    const result = await measureEndpoint({
      name: "failure",
      url: "https://example.test",
      samples: 3,
      concurrency: 2,
      thresholdMs: 1_000,
      fetcher,
    });

    expect(result.failures).toBe(3);
    expect(result.passed).toBe(false);
  });

  it("records network failures without aborting the remaining samples", async () => {
    const fetcher = vi.fn().mockRejectedValue(new Error("socket closed"));
    const result = await measureEndpoint({
      name: "network failure",
      url: "https://example.test",
      samples: 4,
      concurrency: 2,
      thresholdMs: 1_000,
      fetcher,
    });

    expect(result.samples).toBe(4);
    expect(result.failures).toBe(4);
    expect(result.passed).toBe(false);
  });
});
