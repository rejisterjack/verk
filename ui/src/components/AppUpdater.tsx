import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { listen } from "@tauri-apps/api/event";
import { check, type DownloadEvent, type Update } from "@tauri-apps/plugin-updater";
import { invokeTauri, userMessage } from "../lib/api";
import { IconCheck, IconDownload, IconX } from "./Icons";
import { Button } from "./UI";

export interface GitHubUpdateInfo {
  updateAvailable: boolean;
  currentVersion: string;
  latestVersion: string;
  releaseName: string;
  notes: string;
  publishedAt: string | null;
  releaseUrl: string;
  downloadUrl: string | null;
  assetName: string | null;
  assetSize: number | null;
}

export type UpdateStatus =
  | "idle"
  | "checking"
  | "up-to-date"
  | "available"
  | "downloading"
  | "ready"
  | "installing"
  | "error";

interface UpdateProgress {
  downloaded: number;
  total: number | null;
  percent: number | null;
}

interface AppUpdaterContextValue {
  isDesktop: boolean;
  status: UpdateStatus;
  info: GitHubUpdateInfo | null;
  progress: UpdateProgress;
  error: string | null;
  dismissed: boolean;
  checkForUpdates: (options?: { silent?: boolean }) => Promise<UpdateStatus>;
  downloadUpdate: () => Promise<void>;
  restartToUpdate: () => Promise<void>;
  dismissBanner: () => void;
}

const AppUpdaterContext = createContext<AppUpdaterContextValue>({
  isDesktop: false,
  status: "idle",
  info: null,
  progress: { downloaded: 0, total: null, percent: null },
  error: null,
  dismissed: false,
  checkForUpdates: async () => "idle",
  downloadUpdate: async () => {},
  restartToUpdate: async () => {},
  dismissBanner: () => {},
});

function isTauriDesktop(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export function useAppUpdater(): AppUpdaterContextValue {
  return useContext(AppUpdaterContext);
}

export function AppUpdaterProvider({ children }: { children: ReactNode }) {
  const isDesktop = isTauriDesktop();
  const [status, setStatus] = useState<UpdateStatus>("idle");
  const [info, setInfo] = useState<GitHubUpdateInfo | null>(null);
  const [progress, setProgress] = useState<UpdateProgress>({
    downloaded: 0,
    total: null,
    percent: null,
  });
  const [error, setError] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState(false);

  const signedUpdateRef = useRef<Update | null>(null);
  const downloadedPathRef = useRef<string | null>(null);

  useEffect(() => {
    if (!isDesktop) return;
    const unlistenPromise = listen<UpdateProgress>("verk://update-progress", (event) => {
      setProgress(event.payload);
    });
    return () => {
      void unlistenPromise.then((unlisten) => unlisten());
    };
  }, [isDesktop]);

  const checkForUpdates = useCallback(
    async ({ silent = false }: { silent?: boolean } = {}): Promise<UpdateStatus> => {
      if (!isDesktop) return "idle";
      if (!silent) {
        setStatus("checking");
        setError(null);
      }

      try {
        // 1. Try native signed Tauri updater first (active on signed release builds).
        try {
          if (signedUpdateRef.current) {
            await signedUpdateRef.current.close();
            signedUpdateRef.current = null;
          }
          const candidate = await check({ timeout: 12_000 });
          if (candidate) {
            signedUpdateRef.current = candidate;
            setInfo({
              updateAvailable: true,
              currentVersion: candidate.currentVersion,
              latestVersion: candidate.version,
              releaseName: `Verk v${candidate.version}`,
              notes: candidate.body ?? "",
              publishedAt: candidate.date ?? null,
              releaseUrl: `https://github.com/rejisterjack/verk/releases/tag/v${candidate.version}`,
              downloadUrl: null,
              assetName: null,
              assetSize: null,
            });
            setDismissed(false);
            setStatus("available");
            return "available";
          }
        } catch {
          // Unsigned local or fallback build — fall through to GitHub Releases check.
        }

        // 2. Check official GitHub Releases directly from Rust host.
        const gh = await invokeTauri<GitHubUpdateInfo>("check_app_update");
        if (!gh) {
          if (!silent) setStatus("idle");
          return "idle";
        }
        setInfo(gh);
        if (gh.updateAvailable) {
          setDismissed(false);
          setStatus("available");
          return "available";
        }
        if (!silent) setStatus("up-to-date");
        return "up-to-date";
      } catch (err) {
        if (!silent) {
          setError(userMessage(err, "Could not check for updates"));
          setStatus("error");
        }
        return "error";
      }
    },
    [isDesktop],
  );

  const downloadUpdate = useCallback(async () => {
    if (!isDesktop || !info) return;
    setError(null);
    setProgress({ downloaded: 0, total: info.assetSize, percent: 0 });
    setStatus("downloading");

    try {
      if (signedUpdateRef.current) {
        const backup = await invokeTauri("trigger_local_backup", { preUpgrade: true });
        if (!backup) throw new Error("Pre-update backup unavailable.");
        let downloaded = 0;
        let total: number | null = null;
        await signedUpdateRef.current.download((ev: DownloadEvent) => {
          if (ev.event === "Started") {
            downloaded = 0;
            total = ev.data.contentLength ?? null;
            setProgress({ downloaded: 0, total, percent: 0 });
          } else if (ev.event === "Progress") {
            downloaded += ev.data.chunkLength;
            const percent = total && total > 0 ? Math.min(100, Math.round((downloaded * 100) / total)) : null;
            setProgress({ downloaded, total, percent });
          } else {
            setProgress({ downloaded, total: total ?? downloaded, percent: 100 });
          }
        });
        setStatus("ready");
        setDismissed(false);
        return;
      }

      if (!info.downloadUrl || !info.assetName) {
        await invokeTauri("open_external_link", { url: info.releaseUrl });
        setStatus("available");
        return;
      }

      const localPath = await invokeTauri<string>("download_app_update", {
        downloadUrl: info.downloadUrl,
        assetName: info.assetName,
      });
      if (!localPath) throw new Error("Installer download did not complete.");
      downloadedPathRef.current = localPath;
      setStatus("ready");
      setDismissed(false);
    } catch (err) {
      setError(userMessage(err, "Could not download the update"));
      setStatus("error");
    }
  }, [info, isDesktop]);

  const restartToUpdate = useCallback(async () => {
    if (!isDesktop) return;
    setError(null);
    setStatus("installing");
    try {
      if (signedUpdateRef.current) {
        await signedUpdateRef.current.install();
        return;
      }
      if (downloadedPathRef.current) {
        await invokeTauri("install_downloaded_update", {
          installerPath: downloadedPathRef.current,
        });
        return;
      }
      throw new Error("No downloaded update is ready to install.");
    } catch (err) {
      setError(userMessage(err, "Could not launch the update installer"));
      setStatus("ready");
    }
  }, [isDesktop]);

  // Automatic VS Code-style background check: once shortly after launch, then every 4 hours.
  useEffect(() => {
    if (!isDesktop) return;
    const initial = window.setTimeout(() => {
      void checkForUpdates({ silent: true });
    }, 8_000);
    const interval = window.setInterval(() => {
      void checkForUpdates({ silent: true });
    }, 4 * 60 * 60 * 1000);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(interval);
    };
  }, [checkForUpdates, isDesktop]);

  // Allow Help menu or shortcuts to trigger manual check from anywhere.
  useEffect(() => {
    if (!isDesktop) return;
    const onCheckEvent = () => {
      setDismissed(false);
      void checkForUpdates({ silent: false });
    };
    window.addEventListener("verk:check-updates", onCheckEvent);
    return () => window.removeEventListener("verk:check-updates", onCheckEvent);
  }, [checkForUpdates, isDesktop]);

  const dismissBanner = useCallback(() => setDismissed(true), []);

  const showFloatingCard =
    isDesktop &&
    !dismissed &&
    (status === "available" || status === "downloading" || status === "ready");

  return (
    <AppUpdaterContext.Provider
      value={{
        isDesktop,
        status,
        info,
        progress,
        error,
        dismissed,
        checkForUpdates,
        downloadUpdate,
        restartToUpdate,
        dismissBanner,
      }}
    >
      {children}

      {/* VS Code-style floating in-app update notification */}
      {showFloatingCard && info && (
        <aside
          aria-live="polite"
          className="animate-verk-rise fixed right-4 bottom-4 z-50 w-80 rounded-xl border border-separator bg-overlay p-3.5 shadow-dialog"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-accent-soft text-accent-soft-foreground">
                {status === "ready" ? <IconCheck size={13} /> : <IconDownload size={13} />}
              </span>
              <div className="min-w-0">
                <div className="text-[12px] font-semibold text-foreground">
                  {status === "ready"
                    ? `Verk v${info.latestVersion} is ready`
                    : status === "downloading"
                      ? `Downloading Verk v${info.latestVersion}…`
                      : `Verk v${info.latestVersion} available`}
                </div>
                <div className="text-[11px] text-muted">
                  {status === "ready"
                    ? "Your database was backed up. Restart to finish updating."
                    : status === "downloading"
                      ? progress.percent !== null
                        ? `${progress.percent}% · ${Math.ceil(progress.downloaded / 1024).toLocaleString()} KB`
                        : `${Math.ceil(progress.downloaded / 1024).toLocaleString()} KB downloaded`
                      : `Installed v${info.currentVersion} · GitHub Release`}
                </div>
              </div>
            </div>
            <button
              aria-label="Dismiss update notification"
              className="rounded-md p-1 text-muted hover:bg-default hover:text-foreground"
              onClick={dismissBanner}
              type="button"
            >
              <IconX size={12} />
            </button>
          </div>

          {status === "downloading" && (
            <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-default">
              <div
                className="h-full rounded-full bg-accent transition-all duration-150"
                style={{ width: `${progress.percent ?? 15}%` }}
              />
            </div>
          )}

          {status === "available" && (
            <div className="mt-3 flex items-center gap-2">
              <Button onClick={() => void downloadUpdate()} size="xs" variant="primary">
                <IconDownload size={11} />
                Download & install
              </Button>
              <Button
                onClick={() =>
                  void invokeTauri("open_external_link", { url: info.releaseUrl }).catch(() => {})
                }
                size="xs"
                variant="ghost"
              >
                Release notes
              </Button>
            </div>
          )}

          {status === "ready" && (
            <div className="mt-3 flex items-center gap-2">
              <Button onClick={() => void restartToUpdate()} size="xs" variant="primary">
                Restart to update
              </Button>
              <Button onClick={dismissBanner} size="xs" variant="ghost">
                Later
              </Button>
            </div>
          )}
        </aside>
      )}
    </AppUpdaterContext.Provider>
  );
}