import { describe, expect, it } from "vitest";

import { shouldTouchApiKey } from "@/lib/api-key-usage";

describe("API key usage throttling", () => {
  const now = new Date("2026-12-06T00:00:00.000Z");

  it("touches a new or stale key", () => {
    expect(shouldTouchApiKey(null, now)).toBe(true);
    expect(shouldTouchApiKey(new Date("2026-12-05T23:45:00.000Z"), now)).toBe(
      true,
    );
  });

  it("does not write for every request", () => {
    expect(shouldTouchApiKey(new Date("2026-12-05T23:59:00.000Z"), now)).toBe(
      false,
    );
  });
});
