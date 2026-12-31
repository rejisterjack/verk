import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { AppUpdaterProvider, useAppUpdater } from "./AppUpdater";

vi.mock("@tauri-apps/plugin-updater", () => ({ check: vi.fn() }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

function setup() {
  const invoke = vi.fn().mockResolvedValue({ ok: true, updaterConfigured: true });
  vi.stubGlobal("__TAURI_INTERNALS__", { invoke });
  const update = {
    currentVersion: "1.0.0", version: "1.1.0",
    install: vi.fn(), download: vi.fn(), close: vi.fn(),
  };
  vi.mocked(check).mockResolvedValueOnce(update as unknown as Update);
  const { result } = renderHook(useAppUpdater, { wrapper: AppUpdaterProvider });
  return { result, invoke, update };
}

it("invalidates a previous candidate when the next metadata check fails", async () => {
  const { result, invoke, update } = setup();
  await act(async () => { await result.current.checkForUpdates(); });
  expect(result.current.status).toBe("available");
  vi.mocked(check).mockRejectedValueOnce(new Error("no signed platform entry"));
  await act(async () => { await result.current.checkForUpdates(); });
  expect(result.current.info).toBeNull();
  await act(async () => { await result.current.downloadUpdate(); });
  expect(update.close).toHaveBeenCalledOnce();
  expect(update.download).not.toHaveBeenCalled();
  expect(invoke).not.toHaveBeenCalledWith("trigger_local_backup", expect.anything());
});

it.each(["backup", "verification"])("blocks installation after a failed %s", async failure => {
  const { result, invoke, update } = setup();
  if (failure === "backup") invoke.mockResolvedValueOnce({ updaterConfigured: true }).mockResolvedValueOnce(null);
  else update.download.mockRejectedValue(new Error("invalid signature"));
  await act(async () => { await result.current.checkForUpdates(); });
  await act(async () => { await result.current.downloadUpdate(); });
  expect(invoke).toHaveBeenCalledWith("trigger_local_backup", { preUpgrade: true });
  expect(update.download).toHaveBeenCalledTimes(failure === "backup" ? 0 : 1);
  expect(result.current.status).toBe("error");
  expect(result.current.error).toMatch(failure === "backup" ? /backup/ : /signature/);
  await act(async () => { await result.current.restartToUpdate(); });
  expect(update.install).not.toHaveBeenCalled();
});

it("installs only after backup and successful plugin verification", async () => {
  const { result, invoke, update } = setup();
  await act(async () => { await result.current.checkForUpdates(); });
  await act(async () => { await result.current.restartToUpdate(); });
  expect(update.install).not.toHaveBeenCalled();
  await act(async () => { await result.current.downloadUpdate(); });
  expect(invoke.mock.calls[1][0]).toBe("trigger_local_backup");
  expect(invoke.mock.invocationCallOrder[1]).toBeLessThan(update.download.mock.invocationCallOrder[0]);
  expect(result.current.status).toBe("ready");
  await act(async () => { await result.current.restartToUpdate(); });
  expect(update.install).toHaveBeenCalledOnce();
});

it("skips the updater for builds without a signed feed", async () => {
  const { result, invoke } = setup();
  invoke.mockResolvedValue({ updaterConfigured: false });
  await act(async () => { await result.current.checkForUpdates(); });
  expect(result.current.status).toBe("unconfigured");
  expect(check).not.toHaveBeenCalled();
  expect(result.current.info).toBeNull();
});

it.each([
  ["Could not fetch a valid release JSON from the remote", /feed/],
  ["network timeout", /internet connection/],
  ["invalid signature", /signature/],
  ["unexpected response", /safe update/],
] as const)("explains %s without exposing native details", async (reason, message) => {
  const { result } = setup();
  vi.mocked(check).mockReset().mockRejectedValueOnce(reason + " private.example");
  await act(async () => { await result.current.checkForUpdates(); });
  expect(result.current.error).toMatch(message);
  expect(result.current.error).not.toContain("private.example");
  expect(result.current.info).toBeNull();
});
