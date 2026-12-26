import { destinations } from "./navigation";
import { useEffect, useRef } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { listen } from "@tauri-apps/api/event";

function teamBase(pathname: string): string | null {
  const match = pathname.match(/^\/t\/([^/]+)/);
  return match ? `/t/${match[1]}` : null;
}

export function NativeMenuBridge() {
  const location = useLocation();
  const navigate = useNavigate();
  const pathname = useRef(location.pathname);

  useEffect(() => {
    pathname.current = location.pathname;
  }, [location.pathname]);

  useEffect(() => {
    if (!(window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__) {
      return;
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

    return () => {
      void unlistenNavigate.then((unlisten) => unlisten());
      void unlistenSection.then((unlisten) => unlisten());
      void unlistenAction.then((unlisten) => unlisten());
    };
  }, [navigate]);

  return null;
}
