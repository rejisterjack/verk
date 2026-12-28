import { launchingWindow, disconnect } from "./CloudGate";
import {
  useKeyMap,
  keyLabel,
  navShortcut,
  layouts,
  changeLayout,
  canUseShortcuts,
  type KeyMap,
} from "../lib/shortcuts";
import { useInboxAlerts } from "./InboxAlerts";
import { destinations, sections } from "./navigation";
import { useModalFocus } from "./useModalFocus";
import { VerkApiError } from "../lib/api";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Navigate, NavLink, Outlet, useLocation, useNavigate, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, invokeTauri, type Team, type User } from "../lib/api";
import { useAppearance } from "../lib/appearance";
import { useAppUpdater } from "./AppUpdater";
import { CommandPalette } from "./CommandPalette";
import {
  IconChevronDown,
  IconChevronRight,
  IconKeyboard,
  IconSettings,
  IconLogout,
  IconMenu,
  IconMonitor,
  IconMoon,
  IconPlus,
  IconSearch,
  IconSidebar,
  IconSun,
  IconX,
} from "./Icons";
import { Avatar, Kbd } from "./UI";

interface MeResponse {
  user: User;
  teams: Team[];
}

interface NavGroup {
  id: string;
  label: string;
  items: Array<{
    to: string;
    label: string;
    icon: ReactNode;
    badge?: number;
    badgeTone?: "accent" | "warning";
    shortcut?: string;
  }>;
}

function shortcutGroups(keys: KeyMap) {
  return [
    {
      group: "General",
      items: [
        { keys: [navigator.platform.includes("Mac") ? "⌘" : "Ctrl", "K"], desc: "Open command palette" },
        { keys: ["/"], desc: "Jump to search" },
        { keys: ["["], desc: "Toggle sidebar" },
        { keys: ["?"], desc: "Show keyboard shortcuts" },
        { keys: ["Esc"], desc: "Close dialog or inspector" },
      ],
    },
    {
      group: "Navigation",
      items: destinations
        .filter((item) => item.shortcut.startsWith("G "))
        .map((item) => ({
          keys: navShortcut(item.shortcut, keys).split(" "),
          desc: `Go to ${item.label}`,
        })),
    },
    {
      group: "Issues & Triage",
      items: [
        { keys: [keyLabel(keys.create)], desc: "New issue in list or board" },
        { keys: [keyLabel(keys.next), keyLabel(keys.previous)], desc: "Move selection down / up" },
        { keys: ["Enter"], desc: "Open selected issue" },
        { keys: [keyLabel(keys.select)], desc: "Toggle bulk checkbox" },
        {
          keys: [keyLabel(keys.accept), keyLabel(keys.snooze), keyLabel(keys.decline)],
          desc: "Accept, snooze or decline in triage",
        },
      ],
    },
  ];
}

export function Layout() {
  const { teamSlug, identifier } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { prefs, isDark, toggleTheme, update } = useAppearance();
  const updater = useAppUpdater();
  const hasUpdateBadge = updater.status === "available" || updater.status === "ready";

  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try {
      return localStorage.getItem("verk.sidebar") === "hidden";
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem("verk.sidebar", sidebarCollapsed ? "hidden" : "visible");
    } catch {
      /* Session only */
    }
  }, [sidebarCollapsed]);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [teamMenuOpen, setTeamMenuOpen] = useState(false);
  const { name: layout, keys } = useKeyMap();
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>(() => {
    try {
      return JSON.parse(localStorage.getItem("verk.groups") || "{}") ?? {};
    } catch {
      return {};
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem("verk.groups", JSON.stringify(collapsedGroups));
    } catch {
      /* Session only */
    }
  }, [collapsedGroups]);
  const shortcutsRef = useModalFocus(shortcutsOpen, () => setShortcutsOpen(false));
  const drawerRef = useModalFocus(mobileNavOpen, () => setMobileNavOpen(false));
  const teamMenuRef = useRef<HTMLDivElement>(null);
  const pendingChord = useRef<string | null>(null);
  const chordTimer = useRef<number | null>(null);

  const meQuery = useQuery({
    queryKey: ["me"],
    queryFn: () => apiFetch<MeResponse>("/api/auth/me"),
    retry: false,
  });

  // Close mobile drawer on route change
  useEffect(() => {
    setMobileNavOpen(false);
  }, [location.pathname]);

  // Close team menu on outside click
  useEffect(() => {
    if (!teamMenuOpen) return;
    const onClick = (e: MouseEvent) => {
      if (teamMenuRef.current && !teamMenuRef.current.contains(e.target as Node)) {
        setTeamMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", onClick);
    return () => window.removeEventListener("mousedown", onClick);
  }, [teamMenuOpen]);

  // Listen to native/titlebar menu events
  useEffect(() => {
    const onToggleTheme = () => toggleTheme();
    const onShortcuts = () => setShortcutsOpen((prev) => !prev);
    window.addEventListener("verk:toggle-theme", onToggleTheme);
    window.addEventListener("verk:shortcuts", onShortcuts);
    return () => {
      window.removeEventListener("verk:toggle-theme", onToggleTheme);
      window.removeEventListener("verk:shortcuts", onShortcuts);
    };
  }, [toggleTheme]);

  useInboxAlerts(meQuery.data?.user, meQuery.data?.teams);
  const teams = meQuery.data?.teams ?? [];
  const linkedTeams = identifier
    ? teams.filter(
        (t) => t.key.toUpperCase() === identifier.slice(0, identifier.lastIndexOf("-")).toUpperCase(),
      )
    : [];
  const activeTeam = identifier
    ? linkedTeams[0]
    : teams.find((t) => t.slug === teamSlug || t.id === teamSlug);

  // Live sidebar counters (quiet, cached)
  const inboxQuery = useQuery({
    queryKey: ["inbox", activeTeam?.id],
    enabled: Boolean(activeTeam?.id),
    staleTime: 30_000,
    refetchInterval: 60_000,
    queryFn: () =>
      apiFetch<{ notifications: Array<{ readAt: string | null; snoozedUntil?: string | null }> }>(
        `/api/teams/${activeTeam!.id}/inbox`,
      ),
  });

  const triageQuery = useQuery({
    queryKey: ["triage", activeTeam?.id],
    enabled: Boolean(activeTeam?.id),
    staleTime: 30_000,
    queryFn: () => apiFetch<{ issues: Array<{ id: string }> }>(`/api/teams/${activeTeam!.id}/triage`),
  });

  const unreadCount = (inboxQuery.data?.notifications ?? []).filter(
    (n) => !n.readAt && !(n.snoozedUntil && Date.parse(n.snoozedUntil) > Date.now()),
  ).length;
  const triageCount = (triageQuery.data?.issues ?? []).length;

  // Global keyboard shortcuts (G-chords, [, /, ?)
  useEffect(() => {
    if (!activeTeam) return;
    const base = `/t/${activeTeam.slug}`;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "Escape") setTeamMenuOpen(false);
      if (!canUseShortcuts(e)) {
        pendingChord.current = null;
        return;
      }

      const key = e.key.toLowerCase();

      if (pendingChord.current === keys.prefix) {
        pendingChord.current = null;
        if (chordTimer.current) window.clearTimeout(chordTimer.current);
        const dest = destinations.find((item) => item.shortcut === `G ${key.toUpperCase()}`);
        if (dest) {
          e.preventDefault();
          navigate(`${base}/${dest.path}`);
        }
        return;
      }

      if (key === keys.prefix) {
        pendingChord.current = keys.prefix;
        if (chordTimer.current) window.clearTimeout(chordTimer.current);
        chordTimer.current = window.setTimeout(() => {
          pendingChord.current = null;
        }, 900);
        return;
      }

      if (key === "[") {
        e.preventDefault();
        setSidebarCollapsed((prev) => !prev);
      } else if (e.key === "/") {
        e.preventDefault();
        navigate(`${base}/search`);
      } else if (e.key === "?") {
        e.preventDefault();
        setShortcutsOpen((prev) => !prev);
      } else if (e.key === "Escape" && shortcutsOpen) {
        setShortcutsOpen(false);
      }
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      if (chordTimer.current) window.clearTimeout(chordTimer.current);
    };
  }, [activeTeam, navigate, shortcutsOpen, keys]);

  const handleLogout = async () => {
    if (launchingWindow) return disconnect();
    await apiFetch("/api/auth/logout", { method: "POST" });
    qc.clear();
    navigate("/login");
  };

  if (meQuery.isLoading) {
    return (
      <div className="flex h-full min-h-0 flex-1 flex-col items-center justify-center gap-3 overflow-hidden overscroll-none bg-background text-muted">
        <img alt="Verk" className="h-8 w-8 rounded-lg animate-verk-pulse-soft" src="/icon.svg" />
        <span className="text-[12px] font-medium">Loading workspace…</span>
      </div>
    );
  }

  if (meQuery.isError && !(meQuery.error instanceof VerkApiError && meQuery.error.status === 401)) {
    return (
      <main className="flex h-full min-h-0 flex-1 flex-col items-center justify-center gap-4 overflow-hidden overscroll-none">
        <h1 className="text-[18px] font-semibold">Couldn’t open your workspace</h1>
        <button
          className="rounded-md bg-accent px-4 py-2 text-accent-foreground"
          onClick={() => void meQuery.refetch()}
        >
          Try again
        </button>
      </main>
    );
  }
  if (meQuery.isError) {
    return (
      <Navigate
        replace
        to="/login"
        state={{ identifier, returnTo: location.pathname + location.search + location.hash }}
      />
    );
  }

  if (identifier) {
    if (!/^[a-z0-9_]+-[1-9]\d*$/i.test(identifier) || linkedTeams.length !== 1 || !activeTeam) {
      return (
        <main className="flex h-full min-h-0 flex-1 flex-col items-center justify-center gap-3 overflow-hidden overscroll-none">
          <h1 className="font-semibold">Could not match this issue to a team</h1>
          <p className="text-sm text-muted">Check the issue key and your team access.</p>
          <NavLink
            className="text-accent underline"
            to={teams[0] ? `/t/${teams[0].slug}/issues` : "/onboarding"}
          >
            Open Verk
          </NavLink>
        </main>
      );
    }
    const query = new URLSearchParams(location.search);
    query.set("issue", identifier.toUpperCase());
    return <Navigate replace to={"/t/" + activeTeam.slug + "/issues?" + query + location.hash} />;
  }
  if (!activeTeam && teams.length) {
    return (
      <main className="flex h-full flex-col items-center justify-center gap-3">
        <h1 className="font-semibold">This team is unavailable</h1>
        <NavLink className="text-accent underline" to="/t">
          Open Verk
        </NavLink>
      </main>
    );
  }
  if (!activeTeam) {
    return <Navigate replace to="/onboarding" />;
  }

  const base = `/t/${activeTeam.slug}`;

  const groupItems = (group: string): NavGroup["items"] =>
    destinations
      .filter((item) => item.group === group)
      .map(({ path, label, Icon, shortcut }) => ({
        label,
        shortcut: navShortcut(shortcut, keys),
        icon: <Icon size={15} />,
        to: `${base}/${path}`,
        badge: path === "inbox" ? unreadCount : path === "triage" ? triageCount : undefined,
        badgeTone: path === "triage" ? "warning" : "accent",
      }));
  const groups = sections
    .filter((name) => name !== "More")
    .map((name) => ({
      id: name,
      label: name,
      items: groupItems(name),
    }));
  const utilityItems = groupItems("More").filter((item) => item.to.endsWith("/deleted"));

  const cycleTheme = () => {
    const order = ["light", "dark", "system"] as const;
    const next = order[(order.indexOf(prefs.theme) + 1) % order.length];
    update({ theme: next });
  };

  const themeIcon =
    prefs.theme === "system" ? (
      <IconMonitor size={13} />
    ) : isDark ? (
      <IconMoon size={13} />
    ) : (
      <IconSun size={13} />
    );

  const openQuickCapture = () => {
    if ("__TAURI_INTERNALS__" in window) {
      void invokeTauri("open_quick_capture").catch(() => navigate("/quick-capture"));
    } else navigate("/quick-capture");
  };

  const sidebarContent = (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-surface select-none">
      {/* Team Switcher Header */}
      <div className="relative flex h-[var(--toolbar-h)] shrink-0 items-center justify-between gap-1 border-b border-separator/80 px-2.5">
        <div ref={teamMenuRef} className="relative min-w-0 flex-1">
          <button
            aria-expanded={teamMenuOpen}
            aria-haspopup="menu"
            className="flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left transition-colors hover:bg-default/80"
            onClick={() => setTeamMenuOpen((o) => !o)}
            type="button"
          >
            <img alt="Verk" className="h-5 w-5 shrink-0 rounded-md" src="/icon.svg" />
            <span className="truncate text-[13px] font-semibold tracking-tight text-foreground">
              {activeTeam.name}
            </span>
            <IconChevronDown className="ml-auto text-muted" size={12} />
          </button>

          {teamMenuOpen && (
            <div
              className="animate-verk-fade-in absolute top-full left-0 z-40 mt-1.5 w-56 rounded-xl border border-separator bg-overlay p-1.5 shadow-popover"
              role="menu"
            >
              <div className="px-2 py-1 text-[11px] font-medium text-muted">Teams</div>
              {teams.map((t) => (
                <button
                  key={t.id}
                  className={`flex w-full items-center justify-between rounded-md px-2 py-1.5 text-[12px] transition-colors ${
                    t.id === activeTeam.id
                      ? "bg-default font-medium text-foreground"
                      : "text-foreground hover:bg-default/60"
                  }`}
                  onClick={() => {
                    setTeamMenuOpen(false);
                    navigate(`/t/${t.slug}/issues`);
                  }}
                  role="menuitem"
                  type="button"
                >
                  <span className="truncate">{t.name}</span>
                  <span className="font-mono text-[11px] text-muted">{t.key}</span>
                </button>
              ))}
              <div className="my-1 border-t border-separator" />
              <button
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-[12px] text-muted transition-colors hover:bg-default/60 hover:text-foreground"
                onClick={() => {
                  setTeamMenuOpen(false);
                  navigate("/onboarding");
                }}
                role="menuitem"
                type="button"
              >
                <IconPlus size={12} />
                <span>Create new team</span>
              </button>
            </div>
          )}
        </div>

        <button
          aria-label="Collapse sidebar"
          className="hidden h-7 w-7 items-center justify-center rounded-md text-muted transition-colors hover:bg-default/80 hover:text-foreground md:inline-flex"
          onClick={() => setSidebarCollapsed(true)}
          title="Collapse sidebar ([)"
          type="button"
        >
          <IconSidebar size={14} />
        </button>

        <button
          aria-label="Close navigation"
          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted transition-colors hover:bg-default/80 hover:text-foreground md:hidden"
          onClick={() => setMobileNavOpen(false)}
          type="button"
        >
          <IconX size={14} />
        </button>
      </div>

      {/* Quick Actions: Search + Capture */}
      <div className="flex items-center gap-1.5 px-2.5 pt-2.5 pb-1.5">
        <button
          className="flex h-7 flex-1 items-center gap-2 rounded-md border border-separator bg-field-background px-2 text-[12px] text-muted shadow-card transition-colors hover:border-foreground/20 hover:text-foreground"
          onClick={() => window.dispatchEvent(new CustomEvent("verk:command-palette"))}
          type="button"
        >
          <IconSearch size={12} />
          <span className="flex-1 text-left">Search…</span>
          <Kbd>{navigator.platform.includes("Mac") ? "⌘K" : "Ctrl K"}</Kbd>
        </button>
        <button
          aria-label="Quick capture new issue"
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-accent text-accent-foreground shadow-card transition-opacity hover:opacity-90"
          onClick={openQuickCapture}
          title="Quick Capture"
          type="button"
        >
          <IconPlus size={14} />
        </button>
      </div>

      {/* Scrollable Navigation Groups */}
      <nav
        aria-label="Workspace navigation"
        className="workspace-nav verk-scroll-thin min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain px-2.5 py-2"
      >
        {groups.map((group) => {
          const isCollapsed = Boolean(collapsedGroups[group.id]);
          return (
            <div key={group.id}>
              <button
                aria-expanded={!isCollapsed}
                className="flex w-full items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium text-muted transition-colors hover:text-foreground"
                onClick={() =>
                  setCollapsedGroups((prev) => ({
                    ...prev,
                    [group.id]: !prev[group.id],
                  }))
                }
                type="button"
              >
                {isCollapsed ? <IconChevronRight size={11} /> : <IconChevronDown size={11} />}
                <span>{group.label}</span>
              </button>
              {!isCollapsed && (
                <div className="mt-0.5 space-y-px">
                  {group.items.map((item) => (
                    <NavLink
                      key={item.to}
                      title={item.shortcut ? `${item.label}  ${item.shortcut}` : item.label}
                      className={({ isActive }) =>
                        `group flex h-[26px] items-center gap-2 rounded-md px-2 text-[12px] transition-colors ${
                          isActive
                            ? "bg-default font-medium text-foreground shadow-card"
                            : "text-foreground hover:bg-default/60"
                        }`
                      }
                      to={item.to}
                    >
                      {({ isActive }) => (
                        <>
                          <span
                            className={
                              isActive ? "text-foreground" : "text-muted group-hover:text-foreground"
                            }
                          >
                            {item.icon}
                          </span>
                          <span className="min-w-0 flex-1 truncate">{item.label}</span>
                          {typeof item.badge === "number" && item.badge > 0 && (
                            <span
                              className={`rounded-full px-1.5 py-0.5 font-mono text-[11px] font-medium leading-none ${
                                item.badgeTone === "warning"
                                  ? "bg-warning-soft text-warning-soft-foreground"
                                  : "bg-accent-soft text-accent-soft-foreground"
                              }`}
                            >
                              {item.badge > 99 ? "99+" : item.badge}
                            </span>
                          )}
                        </>
                      )}
                    </NavLink>
                  ))}
                </div>
              )}
            </div>
          );
        })}

        <div className="border-t border-separator/70 pt-1.5">
          <div className="space-y-px">
            {utilityItems.map((item) => (
              <NavLink
                key={item.to}
                className={({ isActive }) =>
                  `group flex h-[26px] items-center gap-2 rounded-md px-2 text-[12px] transition-colors ${
                    isActive
                      ? "bg-default font-medium text-foreground shadow-card"
                      : "text-foreground hover:bg-default/60"
                  }`
                }
                to={item.to}
              >
                <span className="text-muted group-hover:text-foreground">{item.icon}</span>
                <span className="min-w-0 flex-1 truncate">{item.label}</span>
              </NavLink>
            ))}
          </div>
        </div>
      </nav>

      {/* Bottom Profile & Theme Dock */}
      <div className="shrink-0 border-t border-separator/80 p-2">
        <div className="flex items-center gap-2 rounded-md px-1.5 py-1">
          <NavLink
            className="flex min-w-0 flex-1 items-center gap-2 rounded-md hover:bg-default"
            title="Account"
            to={`${base}/account`}
          >
            <span className="sr-only">Account</span>
            <Avatar name={meQuery.data?.user.name || meQuery.data?.user.email || "U"} size="md" />
            <div className="min-w-0 flex-1">
              <div className="truncate text-[12px] font-medium leading-tight text-foreground">
                {meQuery.data?.user.name || meQuery.data?.user.email}
              </div>
              <div className="text-[11px] capitalize leading-tight text-muted">
                {activeTeam.role.toLowerCase()}
              </div>
            </div>
          </NavLink>
          <div className="flex items-center gap-0.5">
            <NavLink
              to={hasUpdateBadge ? `${base}/settings?tab=desktop` : `${base}/settings`}
              className="relative inline-flex size-6 items-center justify-center rounded-md text-muted hover:bg-default hover:text-foreground aria-[current=page]:text-accent"
              aria-label={hasUpdateBadge ? "Settings (update available)" : "Settings"}
              title={
                hasUpdateBadge && updater.info
                  ? `Update v${updater.info.latestVersion} available`
                  : "Settings (G S)"
              }
            >
              <IconSettings size={14} />
              {hasUpdateBadge && (
                <span
                  aria-hidden="true"
                  className="absolute top-0.5 right-0.5 h-2 w-2 rounded-full bg-accent ring-1 ring-surface"
                />
              )}
            </NavLink>
            <button
              aria-label={`Theme: ${prefs.theme}`}
              className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted transition-colors hover:bg-default hover:text-foreground"
              onClick={cycleTheme}
              title={`Theme: ${prefs.theme} (click to cycle)`}
              type="button"
            >
              {themeIcon}
            </button>
            <button
              aria-label="Keyboard shortcuts"
              className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted transition-colors hover:bg-default hover:text-foreground"
              onClick={() => setShortcutsOpen(true)}
              title="Keyboard shortcuts (?)"
              type="button"
            >
              <IconKeyboard size={13} />
            </button>
            <button
              aria-label="Sign out"
              className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted transition-colors hover:bg-danger-soft hover:text-danger-soft-foreground"
              onClick={() => void handleLogout()}
              title="Sign out"
              type="button"
            >
              <IconLogout size={13} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex h-full min-h-0 w-full flex-1 overflow-hidden overscroll-none bg-background text-foreground">
      {/* Desktop Sidebar */}
      {!sidebarCollapsed && (
        <aside
          aria-label="Sidebar"
          className="hidden h-full w-[var(--sidebar-w)] shrink-0 overflow-hidden border-r border-separator md:block"
        >
          {sidebarContent}
        </aside>
      )}

      {/* Mobile Drawer Sidebar */}
      {mobileNavOpen && (
        <div
          ref={drawerRef}
          aria-label="Navigation"
          role="dialog"
          aria-modal="true"
          className="fixed inset-x-0 top-[var(--titlebar-h)] bottom-0 z-50 flex md:hidden"
        >
          <div
            aria-hidden="true"
            className="animate-verk-fade-in absolute inset-0 bg-foreground/25 backdrop-blur-xs"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside
            aria-label="Mobile navigation"
            className="animate-verk-drawer-in relative z-10 h-full w-64 max-w-[85vw] overflow-hidden border-r border-separator bg-surface shadow-dialog"
          >
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {/* Compact mobile bar / collapsed desktop restore bar */}
        <div
          className={`flex h-10 shrink-0 items-center justify-between border-b border-separator bg-surface/80 px-3 ${
            sidebarCollapsed ? "flex" : "flex md:hidden"
          }`}
        >
          <div className="flex items-center gap-2">
            <button
              aria-label="Open sidebar"
              className="hidden h-7 w-7 items-center justify-center rounded-md text-muted hover:bg-default hover:text-foreground md:inline-flex"
              onClick={() => setSidebarCollapsed(false)}
              title="Expand sidebar ([)"
              type="button"
            >
              <IconSidebar size={14} />
            </button>
            <button
              aria-label="Open menu"
              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted hover:bg-default hover:text-foreground md:hidden"
              onClick={() => setMobileNavOpen(true)}
              type="button"
            >
              <IconMenu size={15} />
            </button>
            <img alt="Verk" className="h-4 w-4 rounded-sm" src="/icon.svg" />
            <span className="text-[12px] font-semibold text-foreground">{activeTeam.name}</span>
          </div>
          <button
            className="inline-flex h-7 items-center gap-1.5 rounded-md border border-separator bg-field-background px-2 text-[11px] text-muted hover:text-foreground"
            onClick={() => window.dispatchEvent(new CustomEvent("verk:command-palette"))}
            type="button"
          >
            <IconSearch size={11} />
            <span>Search</span>
            <Kbd>{navigator.platform.includes("Mac") ? "⌘K" : "Ctrl K"}</Kbd>
          </button>
        </div>

        <main className="workspace flex min-h-0 flex-1 flex-col overflow-hidden overscroll-none bg-background">
          <Outlet key={activeTeam.id} context={{ team: activeTeam, user: meQuery.data?.user }} />
        </main>
      </div>

      <CommandPalette onToggleTheme={toggleTheme} team={activeTeam} />

      {/* Keyboard Shortcuts Modal */}
      {shortcutsOpen && (
        <div
          ref={shortcutsRef}
          aria-labelledby="shortcuts-title"
          aria-modal="true"
          className="animate-verk-fade-in fixed inset-x-0 top-[var(--titlebar-h)] bottom-0 z-50 flex items-center justify-center bg-foreground/25 p-4 backdrop-blur-xs"
          onClick={() => setShortcutsOpen(false)}
          role="dialog"
        >
          <div
            className="animate-verk-rise verk-scroll-thin max-h-full w-full max-w-md overflow-y-auto rounded-xl border border-separator bg-overlay p-5 shadow-dialog"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-separator pb-3">
              <div className="flex items-center gap-2">
                <IconKeyboard className="text-muted" size={15} />
                <h2 className="text-[14px] font-semibold" id="shortcuts-title">
                  Keyboard Shortcuts
                </h2>
              </div>
              <button
                aria-label="Close shortcuts"
                className="rounded-md p-1 text-muted hover:bg-default hover:text-foreground"
                onClick={() => setShortcutsOpen(false)}
                type="button"
              >
                <IconX size={14} />
              </button>
            </div>
            <div className="mt-4 space-y-4">
              <label className="flex items-center justify-between text-xs">
                Keyboard layout
                <select
                  className="rounded-md border border-separator bg-surface px-2 py-1"
                  value={layout}
                  onChange={(e) => changeLayout(e.target.value === "arrows" ? "arrows" : "classic")}
                >
                  <option value="classic">{layouts.classic.label}</option>
                  <option value="arrows">{layouts.arrows.label}</option>
                </select>
              </label>
              {shortcutGroups(keys).map((section) => (
                <div key={section.group}>
                  <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-muted">
                    {section.group}
                  </div>
                  <div className="space-y-1.5">
                    {section.items.map((item) => (
                      <div key={item.desc} className="flex items-center justify-between text-[12px]">
                        <span className="text-foreground">{item.desc}</span>
                        <span className="flex items-center gap-1">
                          {item.keys.map((k, idx) => (
                            <Kbd key={idx}>{k}</Kbd>
                          ))}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
