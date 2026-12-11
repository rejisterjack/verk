import { afterEach, describe, expect, it, vi } from "vitest";

import { ApiError, apiFetch, describeError } from "@/lib/api-fetch";

function respond(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function failureOf(promise: Promise<unknown>) {
  return await promise.then(
    () => {
      throw new Error("expected the request to fail");
    },
    (error: unknown) => error,
  );
}

describe("apiFetch", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns the parsed body and sends the JSON body with credentials", async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve(respond({ comments: [{ id: "c1" }] })),
    );
    vi.stubGlobal("fetch", fetchMock);

    const data = await apiFetch<{ comments: { id: string }[] }>("/api/x", {
      method: "POST",
      json: { body: "hi" },
    });

    expect(data.comments[0]?.id).toBe("c1");
    const [path, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(path).toBe("/api/x");
    expect(init.credentials).toBe("same-origin");
    expect(init.body).toBe(JSON.stringify({ body: "hi" }));
  });

  it("throws the API's own message with its status and code", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(
          respond(
            { error: "Not a member of this team", code: "FORBIDDEN" },
            403,
          ),
        ),
      ),
    );

    const failure = await failureOf(apiFetch("/api/x"));

    expect(failure).toBeInstanceOf(ApiError);
    expect((failure as ApiError).message).toBe("Not a member of this team");
    expect((failure as ApiError).status).toBe(403);
    expect((failure as ApiError).code).toBe("FORBIDDEN");
  });

  it("answers with a sentence per status when the body has no message", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(new Response("Bad Gateway", { status: 502 })),
      ),
    );

    const failure = (await failureOf(apiFetch("/api/x"))) as ApiError;

    expect(failure.message).toBe(
      "Something went wrong on our side. Try again.",
    );
  });
});

describe("describeError", () => {
  it("keeps a dropped connection plain", () => {
    expect(describeError(new TypeError("Failed to fetch"))).toBe(
      "Couldn't reach the server. Check your connection and try again.",
    );
  });

  it("replaces the server's production placeholder with the error id", () => {
    const error = Object.assign(
      new Error(
        "An error occurred in the Server Components render. The specific message is omitted in production builds to avoid leaking sensitive details.",
      ),
      { digest: "abc123" },
    );

    expect(describeError(error)).toBe(
      "Something went wrong on our side. Error ID: abc123.",
    );
  });

  it("passes a real message through and never returns nothing", () => {
    expect(describeError(new Error("Label not found"))).toBe("Label not found");
    expect(describeError(new Error(""))).toBe("Something went wrong.");
    expect(describeError("not an error")).toBe("Something went wrong.");
  });

  it("cuts a very long message short", () => {
    expect(describeError(new Error("x".repeat(400))).length).toBe(201);
  });
});
