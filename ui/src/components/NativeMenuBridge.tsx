import { destinations } from "./navigation";
import { useEffect, useRef } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

function teamBase(pathname: string): string | null {
  const match = pathname.match(/^\/t\/([^/]+)/);
  return match ? `/t/${match[1]}` : null;
}

function isTauriRuntime(): boolean {
  return Boolean((window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__);
}

export async function sendNativeNotification(title: string, body: string): Promise<void> {
  if (!isTauriRuntime()) return;
  try {
    await invoke("send_native_notification", { title, body });
  } catch {
    // Ignore notification permission errors in headless runs.
  }
}

export function NativeMenuBridge() {
  const location = useLocation();
  const navigate = useNavigate();
  const pathname = useRef(location.pathname);

  useEffect(() => {
    pathname.current = location.pathname;
  }, [location.pathname]);

  useEffect(() => {
    const onNotify = (event: Event) => {
      const detail = (event as CustomEvent<{ title?: string; body?: string }>).detail;
      if (detail?.title) {
        void sendNativeNotification(detail.title, detail.body ?? "");
      }
    };
    window.addEventListener("verk:notify", onNotify);

    if (!isTauriRuntime()) {
      return () => window.removeEventListener("verk:notify", onNotify);
    }

    const unlistenNavigate = listen<string>("verk://navigate", (event) => {
      navigate(event.payload);
    });
    const unlistenSection = listen<string>("verk://navigate-section", (event) => {
      const base = teamBase(pathname.current);
      if (base && destinations.some((item) => item.path === event.payload))
        navigate(`${base}/${event.payload}`);
    });
    const unlistenAction = listen<string>("verk://menu-action", (event) => {
      switch (event.payload) {
        case "command-palette":
          window.dispatchEvent(new CustomEvent("verk:command-palette"));
          break;
        case "reload":
          window.location.reload();
          break;
        case "toggle-theme":
          window.dispatchEvent(new CustomEvent("verk:toggle-theme"));
          break;
      }
    });
    // The WebView delivers File objects to the attachment drop zone. Never
    // navigate a desktop window to a local file dropped outside that zone.
    const preventFileNavigation = (event: DragEvent) => {
      if (event.dataTransfer?.types.includes("Files")) event.preventDefault();
    };
    window.addEventListener("dragover", preventFileNavigation);
    window.addEventListener("drop", preventFileNavigation);

    return () => {
      window.removeEventListener("verk:notify", onNotify);
      void unlistenNavigate.then((unlisten) => unlisten());
      void unlistenSection.then((unlisten) => unlisten());
      void unlistenAction.then((unlisten) => unlisten());
      window.removeEventListener("dragover", preventFileNavigation);
      window.removeEventListener("drop", preventFileNavigation);
    };
  }, [navigate]);

  return null;
}
