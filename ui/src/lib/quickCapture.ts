import type { NavigateFunction } from "react-router-dom";
import { invokeTauri } from "./api";

// Never drop the target if the native window cannot be opened.
export function launchCapture(navigate: NavigateFunction, teamId?: string) {
  const fallback = () =>
    navigate("/quick-capture" + (teamId ? "?" + new URLSearchParams({ teamId }) : ""), {
      state: { fromWorkspace: true },
    });
  if ("__TAURI_INTERNALS__" in window) {
    void invokeTauri("open_quick_capture", { teamId }).catch(fallback);
  } else void fallback();
}
