import { afterEach, describe, expect, it, vi } from "vitest";

import { embed, embeddingsConfigured } from "@/lib/ai";

const original = {
  key: process.env.AI_API_KEY,
  url: process.env.AI_API_URL,
  embeddingUrl: process.env.AI_EMBEDDING_URL,
};

afterEach(() => {
  vi.unstubAllGlobals();
  for (const [name, value] of [
    ["AI_API_KEY", original.key],
    ["AI_API_URL", original.url],
    ["AI_EMBEDDING_URL", original.embeddingUrl],
  ] as const) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

describe("AI embeddings", () => {
  it("uses the compatible embeddings endpoint and validates dimensions", async () => {
    process.env.AI_API_KEY = "test-key";
    process.env.AI_API_URL = "https://ai.example/v1/chat/completions";
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ data: [{ embedding: [0.1, 0.2, 0.3] }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    vi.stubGlobal("fetch", fetchMock);
    await expect(embed("hello", 3)).resolves.toEqual([0.1, 0.2, 0.3]);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://ai.example/v1/embeddings",
      expect.objectContaining({ method: "POST" }),
    );
    expect(embeddingsConfigured()).toBe(true);
  });

  it("returns null for malformed vectors and when no key is configured", async () => {
    delete process.env.AI_API_KEY;
    const fetchMock = vi.fn();

    vi.stubGlobal("fetch", fetchMock);
    await expect(embed("hello", 3)).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();

    process.env.AI_API_KEY = "test-key";
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ data: [{ embedding: [0.1] }] }), {
        status: 200,
      }),
    );
    await expect(embed("hello", 3)).resolves.toBeNull();
  });
});
