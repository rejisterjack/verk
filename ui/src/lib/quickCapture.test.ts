import { afterEach, expect, it, vi } from "vitest";
import { launchCapture } from "./quickCapture";

afterEach(() => vi.unstubAllGlobals());

it("passes the invoking team separately for every native draft", () => {
  const invoke = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("__TAURI_INTERNALS__", { invoke });
  const navigate = vi.fn();
  launchCapture(navigate, "north");
  launchCapture(navigate, "south");
  expect(invoke.mock.calls).toEqual([
    ["open_quick_capture", { teamId: "north" }],
    ["open_quick_capture", { teamId: "south" }],
  ]);
  expect(navigate).not.toHaveBeenCalled();
});

it("preserves exactly one team parameter when opening the native window fails", async () => {
  vi.stubGlobal("__TAURI_INTERNALS__", { invoke: vi.fn().mockRejectedValue(new Error("unavailable")) });
  const navigate = vi.fn();
  launchCapture(navigate, "south&teamId=north");
  await vi.waitFor(() => expect(navigate).toHaveBeenCalledOnce());
  const target = new URL(navigate.mock.calls[0][0], window.location.origin);
  expect(target.pathname).toBe("/quick-capture");
  expect(target.searchParams.getAll("teamId")).toEqual(["south&teamId=north"]);
});
