import {locale as regionalLocale} from "../lib/localization";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { invokeTauri } from "../lib/api";
import { useAppUpdater } from "./AppUpdater";
import { useToast } from "./Toast";

type MenuActionItem =
  | { kind: "separator" }
  | {
      kind: "item";
      label: string;
      shortcut?: string;
      disabled?: boolean;
      onSelect: () => void;
    };

interface TopMenu {
  id: string;
  label: string;
  items: MenuActionItem[];
}

function isTauriWindows(): boolean {
  if (typeof window === "undefined") return false;
  return (
    "__TAURI_INTERNALS__" in window &&
    typeof navigator !== "undefined" &&
    /Windows/i.test(navigator.userAgent)
  );
}

function teamBase(pathname: string): string | null {
  const match = pathname.match(/^\/t\/([^/]+)/);
  return match ? `/t/${match[1]}` : null;
}

export function DesktopTitlebar() {
  const location = useLocation();
  const navigate = useNavigate();
  const { toast } = useToast();
  const updater = useAppUpdater();
  const enabled = isTauriWindows() && location.pathname !== "/quick-capture";

  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const [maximized, setMaximized] = useState(false);
  const barRef = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    document.documentElement.style.setProperty("--titlebar-h", enabled ? "34px" : "0px");
    return () => {
      document.documentElement.style.setProperty("--titlebar-h", "0px");
    };
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    let unlisten: (() => void) | undefined;
    const win = getCurrentWindow();
    const sync = () => {
      void win
        .isMaximized()
        .then(setMaximized)
        .catch(() => {});
    };
    sync();
    void win
      .onResized(sync)
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      unlisten?.();
    };
  }, [enabled]);

  useEffect(() => {
    if (!openMenu) return;
    const onMouseDown = (event: MouseEvent) => {
      if (barRef.current && !barRef.current.contains(event.target as Node)) {
        setOpenMenu(null);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpenMenu(null);
      }
    };
    window.addEventListener("mousedown", onMouseDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [openMenu]);

  const base = teamBase(location.pathname);

  const goTo = useCallback(
    (section: string) => {
      if (base) {
        navigate(`${base}/${section}`);
      }
    },
    [base, navigate],
  );

  const openNewWindow = useCallback(() => {
    void invokeTauri("open_new_window", {
      path: base ? `${base}/issues` : "/",
      title: "Verk",
    }).catch(() => {});
  }, [base]);

  const openQuickCapture = useCallback(() => {
    void invokeTauri("open_quick_capture").catch(() => navigate("/quick-capture"));
  }, [navigate]);

  const runBackup = useCallback(() => {
    void invokeTauri<{ bytes?: number }>("trigger_local_backup", { preUpgrade: false })
      .then((res) => {
        toast({
          title: "Database backup saved",
          description: res?.bytes
            ? `${Math.ceil(res.bytes / 1024).toLocaleString(regionalLocale)} KB verified on this device.`
            : undefined,
          tone: "success",
        });
      })
      .catch(() => {
        toast({ title: "Backup failed", tone: "danger" });
      });
  }, [toast]);

  const toggleFullscreen = useCallback(() => {
    const win = getCurrentWindow();
    void win
      .isFullscreen()
      .then((fs) => win.setFullscreen(!fs))
      .catch(() => {});
  }, []);

  const openExternal = useCallback((url: string) => {
    void invokeTauri("open_external_link", { url }).catch(() => {
      window.open(url, "_blank", "noopener,noreferrer");
    });
  }, []);

  const execEdit = useCallback((command: string) => {
    try {
      document.execCommand(command);
    } catch {
      // Ignore if current target does not support execCommand.
    }
  }, []);

  // Windows menu keyboard accelerators (replaces Win32 native menu bar accelerators)
  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "F11") {
        event.preventDefault();
        toggleFullscreen();
        return;
      }
      if (!event.ctrlKey || event.altKey || event.metaKey) return;
      const lower = event.key.toLowerCase();
      if (event.shiftKey && lower === "l") {
        event.preventDefault();
        window.dispatchEvent(new CustomEvent("verk:toggle-theme"));
      } else if (!event.shiftKey && lower === "n") {
        event.preventDefault();
        openNewWindow();
      } else if (!event.shiftKey && event.key === ",") {
        event.preventDefault();
        goTo("settings");
      } else if (!event.shiftKey && base) {
        const numberMap: Record<string, string> = {
          "1": "issues",
          "2": "board",
          "3": "triage",
          "4": "inbox",
          "5": "cycles",
          "6": "projects",
          "7": "roadmap",
          "8": "docs",
          "9": "customers",
        };
        const target = numberMap[event.key];
        if (target) {
          event.preventDefault();
          navigate(`${base}/${target}`);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [base, enabled, goTo, navigate, openNewWindow, toggleFullscreen]);

  if (!enabled) return null;

  const win = getCurrentWindow();

  const menus: TopMenu[] = [
    {
      id: "file",
      label: "File",
      items: [
        { kind: "item", label: "New Window", shortcut: "Ctrl+N", onSelect: openNewWindow },
        {
          kind: "item",
          label: "Quick Capture…",
          shortcut: "Ctrl+Shift+V",
          onSelect: openQuickCapture,
        },
        { kind: "separator" },
        { kind: "item", label: "Back Up Database Now", onSelect: runBackup },
        {
          kind: "item",
          label: "Settings…",
          shortcut: "Ctrl+,",
          disabled: !base,
          onSelect: () => goTo("settings"),
        },
        { kind: "separator" },
        {
          kind: "item",
          label: "Close Window",
          shortcut: "Alt+F4",
          onSelect: () => void win.close().catch(() => {}),
        },
      ],
    },
    {
      id: "edit",
      label: "Edit",
      items: [
        { kind: "item", label: "Undo", shortcut: "Ctrl+Z", onSelect: () => execEdit("undo") },
        { kind: "item", label: "Redo", shortcut: "Ctrl+Y", onSelect: () => execEdit("redo") },
        { kind: "separator" },
        { kind: "item", label: "Cut", shortcut: "Ctrl+X", onSelect: () => execEdit("cut") },
        { kind: "item", label: "Copy", shortcut: "Ctrl+C", onSelect: () => execEdit("copy") },
        {
          kind: "item",
          label: "Paste",
          shortcut: "Ctrl+V",
          onSelect: () => execEdit("paste"),
        },
        { kind: "separator" },
        {
          kind: "item",
          label: "Select All",
          shortcut: "Ctrl+A",
          onSelect: () => execEdit("selectAll"),
        },
      ],
    },
    {
      id: "view",
      label: "View",
      items: [
        {
          kind: "item",
          label: "Command Palette…",
          shortcut: "Ctrl+K",
          onSelect: () => window.dispatchEvent(new CustomEvent("verk:command-palette")),
        },
        {
          kind: "item",
          label: "Reload",
          shortcut: "Ctrl+R",
          onSelect: () => window.location.reload(),
        },
        {
          kind: "item",
          label: "Toggle Light / Dark Theme",
          shortcut: "Ctrl+Shift+L",
          onSelect: () => window.dispatchEvent(new CustomEvent("verk:toggle-theme")),
        },
        { kind: "separator" },
        {
          kind: "item",
          label: "Toggle Full Screen",
          shortcut: "F11",
          onSelect: toggleFullscreen,
        },
      ],
    },
    {
      id: "go",
      label: "Go",
      items: [
        {
          kind: "item",
          label: "Issues",
          shortcut: "Ctrl+1",
          disabled: !base,
          onSelect: () => goTo("issues"),
        },
        {
          kind: "item",
          label: "Board",
          shortcut: "Ctrl+2",
          disabled: !base,
          onSelect: () => goTo("board"),
        },
        {
          kind: "item",
          label: "Triage",
          shortcut: "Ctrl+3",
          disabled: !base,
          onSelect: () => goTo("triage"),
        },
        {
          kind: "item",
          label: "Inbox",
          shortcut: "Ctrl+4",
          disabled: !base,
          onSelect: () => goTo("inbox"),
        },
        {
          kind: "item",
          label: "Search",
          shortcut: "/",
          disabled: !base,
          onSelect: () => goTo("search"),
        },
        { kind: "separator" },
        {
          kind: "item",
          label: "Cycles",
          shortcut: "Ctrl+5",
          disabled: !base,
          onSelect: () => goTo("cycles"),
        },
        {
          kind: "item",
          label: "Projects",
          shortcut: "Ctrl+6",
          disabled: !base,
          onSelect: () => goTo("projects"),
        },
        {
          kind: "item",
          label: "Roadmap",
          shortcut: "Ctrl+7",
          disabled: !base,
          onSelect: () => goTo("roadmap"),
        },
        {
          kind: "item",
          label: "Documents",
          shortcut: "Ctrl+8",
          disabled: !base,
          onSelect: () => goTo("docs"),
        },
        {
          kind: "item",
          label: "Customers",
          shortcut: "Ctrl+9",
          disabled: !base,
          onSelect: () => goTo("customers"),
        },
        {
          kind: "item",
          label: "Coding Agents",
          disabled: !base,
          onSelect: () => goTo("agents"),
        },
        {
          kind: "item",
          label: "MCP & Skills",
          disabled: !base,
          onSelect: () => goTo("mcp"),
        },
      ],
    },
    {
      id: "window",
      label: "Window",
      items: [
        {
          kind: "item",
          label: "Minimize",
          onSelect: () => void win.minimize().catch(() => {}),
        },
        {
          kind: "item",
          label: maximized ? "Restore" : "Maximize",
          onSelect: () => void win.toggleMaximize().catch(() => {}),
        },
        { kind: "separator" },
        {
          kind: "item",
          label: "Close Window",
          onSelect: () => void win.close().catch(() => {}),
        },
      ],
    },
    {
      id: "help",
      label: "Help",
      items: [
        {
          kind: "item",
          label:
            updater.status === "ready" && updater.info
              ? `Restart to Update (v${updater.info.latestVersion})`
              : updater.status === "available" && updater.info
                ? `Download Update (v${updater.info.latestVersion})…`
                : updater.status === "checking"
                  ? "Checking for Updates…"
                  : "Check for Updates…",
          disabled: updater.status === "checking" || updater.status === "downloading",
          onSelect: () => {
            if (updater.status === "ready") {
              void updater.restartToUpdate();
            } else if (updater.status === "available") {
              void updater.downloadUpdate();
            } else {
              void updater.checkForUpdates({ silent: false }).then((result) => {
                if (result === "up-to-date") {
                  toast({ title: "Verk is up to date", tone: "success" });
                } else if (result === "error") {
                  toast({ title: "Could not check for updates", tone: "warning" });
                }
              });
            }
          },
        },
        {
          kind: "item",
          label: "Keyboard Shortcuts",
          shortcut: "?",
          disabled: !base,
          onSelect: () => window.dispatchEvent(new CustomEvent("verk:shortcuts")),
        },
        { kind: "separator" },
        {
          kind: "item",
          label: "Verk User Guide",
          onSelect: () =>
            openExternal("https://github.com/rejisterjack/verk/blob/main/docs/desktop-user-guide.md"),
        },
        {
          kind: "item",
          label: "Report an Issue…",
          onSelect: () => openExternal("https://github.com/rejisterjack/verk/issues/new"),
        },
      ],
    },
  ];

  const handleDragMouseDown = (event: React.MouseEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    if (event.detail === 2) {
      void win.toggleMaximize().catch(() => {});
      return;
    }
    setOpenMenu(null);
    void win.startDragging().catch(() => {});
  };

  return (
    <header
      ref={barRef}
      aria-label="Window title bar"
      className="relative z-[90] flex h-[34px] w-full shrink-0 items-center border-b border-separator bg-surface text-foreground select-none"
    >
      {/* Left: Brand icon + Single-row VS Code-style application menus */}
      <div className="flex h-full items-center pl-2.5 pr-1">
        <img alt="" className="mr-2 h-4 w-4 shrink-0 rounded-[4px]" src="/icon.svg" />
        <nav aria-label="Application menu" className="flex h-full items-center gap-0.5" role="menubar">
          {menus.map((menu) => {
            const isOpen = openMenu === menu.id;
            return (
              <div key={menu.id} className="relative flex h-full items-center">
                <button
                  aria-expanded={isOpen}
                  aria-haspopup="menu"
                  className={`flex h-6 items-center rounded-md px-2 text-[12px] transition-colors ${
                    isOpen
                      ? "bg-default text-foreground"
                      : "text-foreground/85 hover:bg-default/80 hover:text-foreground"
                  }`}
                  onClick={() => setOpenMenu((prev) => (prev === menu.id ? null : menu.id))}
                  onMouseEnter={() => {
                    if (openMenu) setOpenMenu(menu.id);
                  }}
                  role="menuitem"
                  type="button"
                >
                  {menu.label}
                </button>

                {isOpen && (
                  <div
                    className="animate-verk-fade-in absolute top-full left-0 z-50 mt-0.5 min-w-52 rounded-lg border border-separator bg-overlay p-1 shadow-popover"
                    role="menu"
                  >
                    {menu.items.map((item, idx) =>
                      item.kind === "separator" ? (
                        <div key={`sep-${idx}`} className="my-1 border-t border-separator" role="separator" />
                      ) : (
                        <button
                          key={item.label}
                          className="flex w-full items-center justify-between gap-4 rounded-md px-2.5 py-1.5 text-left text-[12px] text-foreground transition-colors hover:bg-default disabled:pointer-events-none disabled:opacity-45"
                          disabled={item.disabled}
                          onClick={() => {
                            setOpenMenu(null);
                            item.onSelect();
                          }}
                          role="menuitem"
                          type="button"
                        >
                          <span>{item.label}</span>
                          {item.shortcut && (
                            <span className="font-mono text-[11px] text-muted">{item.shortcut}</span>
                          )}
                        </button>
                      ),
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </nav>
      </div>

      {/* Center: Draggable window title region */}
      <div
        className="flex h-full min-w-8 flex-1 items-center justify-center"
        data-tauri-drag-region
        onMouseDown={handleDragMouseDown}
      >
        <span className="pointer-events-none text-[12px] font-medium text-muted">Verk</span>
      </div>

      {/* Right: Optional VS Code-style update pill + Windows 11-style caption controls */}
      <div className="flex h-full shrink-0 items-center">
        {(updater.status === "available" || updater.status === "ready") && updater.info && (
          <button
            className="mr-2 inline-flex h-5 items-center gap-1 rounded-full bg-accent-soft px-2 text-[11px] font-medium text-accent-soft-foreground transition-opacity hover:opacity-90"
            onClick={() => {
              if (updater.status === "ready") {
                void updater.restartToUpdate();
              } else {
                void updater.downloadUpdate();
              }
            }}
            type="button"
          >
            <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-accent" />
            {updater.status === "ready"
              ? `Restart to update v${updater.info.latestVersion}`
              : `Update v${updater.info.latestVersion}`}
          </button>
        )}
        <button
          aria-label="Minimize"
          className="inline-flex h-full w-11 items-center justify-center text-muted transition-colors hover:bg-default hover:text-foreground"
          onClick={() => void win.minimize().catch(() => {})}
          title="Minimize"
          type="button"
        >
          <svg aria-hidden="true" className="h-2.5 w-2.5" fill="none" stroke="currentColor" strokeWidth="1.2" viewBox="0 0 10 10">
            <line x1="1" x2="9" y1="5" y2="5" />
          </svg>
        </button>
        <button
          aria-label={maximized ? "Restore" : "Maximize"}
          className="inline-flex h-full w-11 items-center justify-center text-muted transition-colors hover:bg-default hover:text-foreground"
          onClick={() => void win.toggleMaximize().catch(() => {})}
          title={maximized ? "Restore" : "Maximize"}
          type="button"
        >
          {maximized ? (
            <svg aria-hidden="true" className="h-2.5 w-2.5" fill="none" stroke="currentColor" strokeWidth="1.2" viewBox="0 0 10 10">
              <rect height="6.5" rx="0.5" width="6.5" x="1" y="2.5" />
              <path d="M2.5 2.5V1.2A.2.2 0 0 1 2.7 1h6.1a.2.2 0 0 1 .2.2v6.1a.2.2 0 0 1-.2.2H7.5" />
            </svg>
          ) : (
            <svg aria-hidden="true" className="h-2.5 w-2.5" fill="none" stroke="currentColor" strokeWidth="1.2" viewBox="0 0 10 10">
              <rect height="7.5" rx="0.5" width="7.5" x="1.25" y="1.25" />
            </svg>
          )}
        </button>
        <button
          aria-label="Close"
          className="inline-flex h-full w-11 items-center justify-center text-muted transition-colors hover:bg-danger hover:text-danger-foreground"
          onClick={() => void win.close().catch(() => {})}
          title="Close"
          type="button"
        >
          <svg aria-hidden="true" className="h-2.5 w-2.5" fill="none" stroke="currentColor" strokeWidth="1.25" viewBox="0 0 10 10">
            <line x1="1.5" x2="8.5" y1="1.5" y2="8.5" />
            <line x1="8.5" x2="1.5" y1="1.5" y2="8.5" />
          </svg>
        </button>
      </div>
    </header>
  );
}