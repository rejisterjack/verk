import { expect, it, vi } from "vitest";
import { createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { VerkApiError } from "./api";
import { reconnectDelay, temporaryFailure, useWorkspaceSession } from "./workspaceSession";

function failure(status: number, code = "SERVER_ERROR", retryAfter?: string) {
  return new VerkApiError(status, { code, error: "hidden internal error" }, retryAfter);
}

it("only retries transient workspace reads", () => {
  for (const status of [408, 429, 500, 502, 503, 504]) expect(temporaryFailure(failure(status))).toBe(true);
  for (const status of [400, 401, 403, 404, 409, 422, 501]) expect(temporaryFailure(failure(status))).toBe(false);
  expect(temporaryFailure(failure(503, "WORKSPACE_MOVED"))).toBe(false);
  expect(temporaryFailure(new TypeError("Failed to fetch"))).toBe(true);
  expect(temporaryFailure(new DOMException("Timeout", "TimeoutError"))).toBe(true);
  expect(temporaryFailure(new DOMException("Cancelled", "AbortError"))).toBe(false);
});

it("backs off to 30 seconds and honors a longer server delay", () => {
  expect([0, 1, 2, 3, 4, 5, 30].map(i => reconnectDelay(i, failure(503))))
    .toEqual([1000, 2000, 4000, 8000, 16000, 30000, 30000]);
  expect(reconnectDelay(0, failure(429, "BUSY", "65"))).toBe(65000);
});


it("aborts stalled reads, retries once the deadline passes and cancels on exit", async () => {
  const client = new QueryClient();
  const requests: AbortSignal[] = [];
  vi.useFakeTimers();
  vi.stubGlobal("fetch", (_url: string, init: RequestInit) => new Promise<Response>((_, reject) => {
    const signal = init.signal!;
    requests.push(signal);
    signal.addEventListener("abort", () => reject(new DOMException("Cancelled", "AbortError")));
  }));
  const {result, unmount} = renderHook(useWorkspaceSession, {
    wrapper: ({children}: {children: ReactNode}) => createElement(QueryClientProvider, {client}, children),
  });
  const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  try {
    await tick(29_999);
    expect(requests).toHaveLength(1);
    expect(requests[0].aborted).toBe(false);
    await tick(10);
    expect(requests[0].aborted).toBe(true);
    expect(result.current.recoverable).toBe(true);
    await tick(1001);
    expect(requests).toHaveLength(2);
    unmount();
    expect(requests[1].aborted).toBe(true);
    await tick(60_000);
    expect(requests).toHaveLength(2);
  } finally {
    client.clear();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
