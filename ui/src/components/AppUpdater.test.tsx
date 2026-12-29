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
  const invoke = vi.fn().mockResolvedValue({ ok: true });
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
  expect(invoke).not.toHaveBeenCalled();
});

it.each(["backup", "verification"])("blocks installation after a failed %s", async failure => {
  const { result, invoke, update } = setup();
  if (failure === "backup") invoke.mockResolvedValue(null);
  else update.download.mockRejectedValue(new Error("invalid signature"));
  await act(async () => { await result.current.checkForUpdates(); });
  await act(async () => { await result.current.downloadUpdate(); });
  expect(invoke).toHaveBeenCalledWith("trigger_local_backup", { preUpgrade: true });
  expect(update.download).toHaveBeenCalledTimes(failure === "backup" ? 0 : 1);
  expect(result.current.status).toBe("error");
  await act(async () => { await result.current.restartToUpdate(); });
  expect(update.install).not.toHaveBeenCalled();
});

it("installs only after backup and successful plugin verification", async () => {
  const { result, invoke, update } = setup();
  await act(async () => { await result.current.checkForUpdates(); });
  await act(async () => { await result.current.restartToUpdate(); });
  expect(update.install).not.toHaveBeenCalled();
  await act(async () => { await result.current.downloadUpdate(); });
  expect(invoke).toHaveBeenCalledBefore(update.download);
  expect(result.current.status).toBe("ready");
  await act(async () => { await result.current.restartToUpdate(); });
  expect(update.install).toHaveBeenCalledOnce();
});
