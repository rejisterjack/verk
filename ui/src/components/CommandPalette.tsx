import { launchCapture } from "../lib/quickCapture";
import { useKeyMap, changeLayout, navShortcut, editing } from "../lib/shortcuts";
import { destinations, resultPath } from "./navigation";
import { useModalFocus } from "./useModalFocus";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { apiFetch, type Team } from "../lib/api";
import { IconDocs, IconIssues, IconKeyboard, IconMoon, IconPalette, IconPlus, IconProjects, IconSearch } from "./Icons";
import { Kbd } from "./UI";

interface PaletteItem {
  id: string;
  group: "Results" | "Navigation" | "Actions";
  label: string;
  meta?: string;
  icon: ReactNode;
  shortcut?: string[];
  action: () => void;
}

export function CommandPalette({ team, onToggleTheme }: { team: Team; onToggleTheme: () => void }) {
  const { name, keys } = useKeyMap();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const navigate = useNavigate();
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || (!open && editing(e.target))) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (open || !document.querySelector('[aria-modal="true"]')) setOpen(!open);
      } else if (e.key === "Escape") {
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    const onNativeOpen = () => {
      if (!document.querySelector('[aria-modal="true"]')) setOpen(true);
    };
    window.addEventListener("verk:command-palette", onNativeOpen);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("verk:command-palette", onNativeOpen);
    };
  }, [open]);

  useEffect(() => {
    if (!open) {
      setQ("");
      setActiveIndex(0);
    }
  }, [open]);

  const searchQuery = useQuery({
    queryKey: ["cmdk-search", team.id, q],
    enabled: open && q.trim().length > 0,
    queryFn: ({ signal }) =>
      apiFetch<{
        results: Array<{
          id: string;
          kind: string;
          identifier?: string;
          title: string;
        }>;
      }>(`/api/teams/${team.id}/search?q=${encodeURIComponent(q)}&limit=8`, { signal }),
  });

  const items = useMemo<PaletteItem[]>(() => {
    const base = `/t/${team.slug}`;
    const term = q.trim().toLowerCase();

    const hits: PaletteItem[] = (searchQuery.data?.results ?? []).map((hit) => ({
      id: `hit-${hit.id}`,
      group: "Results",
      label: hit.title,
      meta: hit.identifier ?? hit.kind,
      icon:
        hit.kind === "project" ? (
          <IconProjects size={14} />
        ) : hit.kind === "document" || hit.kind === "doc" ? (
          <IconDocs size={14} />
        ) : (
          <IconIssues size={14} />
        ),
      action: () => navigate(resultPath(base, hit)),
    }));

    const navCommands: PaletteItem[] = destinations.map(({ path, label, Icon, shortcut }) => ({
      id: `nav-${path}`,
      group: "Navigation",
      label: `Go to ${label}`,
      icon: <Icon size={15} />,
      shortcut: shortcut ? navShortcut(shortcut, keys).split(" ") : undefined,
      action: () => navigate(`${base}/${path}`),
    }));

    const actionCommands: PaletteItem[] = [
      {
        id: "act-keyboard",
        group: "Actions",
        label: "Show keyboard shortcuts",
        icon: <IconKeyboard size={14} />,
        shortcut: ["?"],
        action: () => window.dispatchEvent(new Event("verk:shortcuts")),
      },
      {
        id: "act-keymap",
        group: "Actions",
        label: name === "classic" ? "Use arrow key shortcuts" : "Use classic shortcuts",
        icon: <IconKeyboard size={14} />,
        action: () => changeLayout(name === "classic" ? "arrows" : "classic"),
      },
      {
        id: "act-capture",
        group: "Actions",
        label: "Open Quick Capture",
        icon: <IconPlus size={14} />,
        action: () => launchCapture(navigate, team.id),
      },
      {
        id: "act-theme",
        group: "Actions",
        label: "Toggle Light / Dark Theme",
        icon: <IconMoon size={14} />,
        action: onToggleTheme,
      },
      {
        id: "act-appearance",
        group: "Actions",
        label: "Customize Appearance & Accent",
        icon: <IconPalette size={14} />,
        action: () => navigate(`${base}/settings?tab=appearance`),
      },
    ];

    const filtered = [...actionCommands, ...navCommands]
      .filter((c) => c.id !== "act-capture" || team.role !== "GUEST")
      .filter((c) => (term ? c.label.toLowerCase().includes(term) : true));

    return [...hits, ...filtered];
  }, [navigate, onToggleTheme, q, searchQuery.data?.results, team.slug, team.id, team.role, keys, name]);

  useEffect(() => {
    setActiveIndex(0);
  }, [q, items.length]);

  // Keep active row scrolled into view
  useEffect(() => {
    const el = listRef.current?.querySelector(`[data-cmd-idx="${activeIndex}"]`);
    el?.scrollIntoView?.({ block: "nearest" });
  }, [activeIndex]);

  const dialogRef = useModalFocus(open, () => setOpen(false));
  if (!open) return null;

  const runItem = (item: PaletteItem) => {
    setOpen(false);
    item.action();
  };

  const groups: Array<"Results" | "Actions" | "Navigation"> = ["Results", "Actions", "Navigation"];

  let runningIdx = -1;

  return (
    <div
      ref={dialogRef}
      aria-label="Command palette"
      aria-modal="true"
      className="animate-verk-fade-in fixed inset-x-0 top-[var(--titlebar-h)] bottom-0 z-50 flex items-start justify-center bg-foreground/25 px-4 pt-[12vh] backdrop-blur-xs"
      onClick={() => setOpen(false)}
      role="dialog"
    >
      <div
        className="animate-verk-rise w-full max-w-xl overflow-hidden rounded-xl border border-separator bg-overlay shadow-dialog"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Search Input Header */}
        <div className="flex items-center gap-2.5 border-b border-separator px-3.5">
          <IconSearch className="text-muted" size={15} />
          <input
            aria-label="Search or run a command"
            data-initial-focus
            className="h-12 flex-1 bg-transparent text-[14px] text-foreground placeholder:text-muted focus:outline-none"
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setActiveIndex((prev) => (items.length ? (prev + 1) % items.length : 0));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActiveIndex((prev) => (items.length ? (prev - 1 + items.length) % items.length : 0));
              } else if (e.key === "Enter" && items[activeIndex]) {
                e.preventDefault();
                runItem(items[activeIndex]);
              }
            }}
            placeholder="Search issues, docs, or type a command…"
            value={q}
          />
          <Kbd>ESC</Kbd>
        </div>

        {/* Grouped Command List */}
        <div ref={listRef} className="verk-scroll-thin max-h-[min(52dvh,400px)] overflow-y-auto p-2">
          {searchQuery.isFetching && (
            <div role="status" className="px-3 py-2 text-xs text-muted">Searching workspace…</div>
          )}
          {searchQuery.isError && !searchQuery.isFetching && (
            <button type="button" className="px-3 py-2 text-xs text-danger" onClick={() => void searchQuery.refetch()}>
              Couldn’t search the workspace. Retry
            </button>
          )}
          {items.length === 0 && searchQuery.isSuccess && !searchQuery.isFetching ? (
            <div className="px-3 py-8 text-center text-[12px] text-muted">No results for “{q}”.</div>
          ) : (
            groups.map((group) => {
              const groupItems = items.filter((item) => item.group === group);
              if (groupItems.length === 0) return null;
              return (
                <div key={group} className="mb-2 last:mb-0">
                  <div className="px-2.5 py-1 text-[11px] font-medium text-muted">
                    {group === "Results" ? "Search results" : group}
                  </div>
                  {groupItems.map((item) => {
                    runningIdx += 1;
                    const idx = runningIdx;
                    const selected = idx === activeIndex;
                    return (
                      <button
                        key={item.id}
                        className={`flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-[13px] transition-colors ${
                          selected ? "bg-default text-foreground" : "text-foreground/90 hover:bg-default/60"
                        }`}
                        data-cmd-idx={idx}
                        onClick={() => runItem(item)}
                        onMouseEnter={() => setActiveIndex(idx)}
                        type="button"
                      >
                        <span className={selected ? "text-accent" : "text-muted"}>{item.icon}</span>
                        {item.meta && (
                          <span className="shrink-0 rounded-full bg-surface px-1.5 py-0.5 font-mono text-[11px] text-muted">
                            {item.meta}
                          </span>
                        )}
                        <span className="min-w-0 flex-1 truncate font-medium">{item.label}</span>
                        {item.shortcut && (
                          <span className="flex shrink-0 items-center gap-0.5">
                            {item.shortcut.map((k, kIdx) => (
                              <Kbd key={kIdx}>{k}</Kbd>
                            ))}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              );
            })
          )}
        </div>

        {/* Footer Hint */}
        <div className="flex items-center justify-between border-t border-separator bg-surface/60 px-3.5 py-2 text-[11px] text-muted">
          <div className="flex items-center gap-3">
            <span className="flex items-center gap-1">
              <Kbd>↑</Kbd>
              <Kbd>↓</Kbd> Navigate
            </span>
            <span className="flex items-center gap-1">
              <Kbd>↵</Kbd> Select
            </span>
          </div>
          <span className="font-mono">{team.key}</span>
        </div>
      </div>
    </div>
  );
}
