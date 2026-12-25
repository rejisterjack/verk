import { useEffect, useState } from "react";
import { NavLink, Outlet, useNavigate, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, invokeTauri, type Team, type User } from "../lib/api";
import { CommandPalette } from "./CommandPalette";

interface MeResponse {
  user: User;
  teams: Team[];
}

export function Layout() {
  const { teamSlug } = useParams<{ teamSlug: string }>();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [dark, setDark] = useState(
    () => document.documentElement.classList.contains("dark"),
  );

  const meQuery = useQuery({
    queryKey: ["me"],
    queryFn: () => apiFetch<MeResponse>("/api/auth/me"),
    retry: false,
  });

  useEffect(() => {
    if (meQuery.isError) {
      navigate("/login", { replace: true });
    }
  }, [meQuery.isError, navigate]);

  const toggleTheme = () => {
    const next = !dark;
    setDark(next);
    document.documentElement.classList.toggle("dark", next);
    document.documentElement.setAttribute(
      "data-theme",
      next ? "dark" : "light",
    );
  };

  useEffect(() => {
    const onToggleTheme = () => toggleTheme();
    window.addEventListener("verk:toggle-theme", onToggleTheme);
    return () => window.removeEventListener("verk:toggle-theme", onToggleTheme);
  }, [dark]);

  const handleLogout = async () => {
    await apiFetch("/api/auth/logout", { method: "POST" });
    qc.clear();
    navigate("/login");
  };

  if (meQuery.isLoading) {
    return (
      <div className="flex h-screen items-center justify-center bg-background text-muted">
        Loading Verk…
      </div>
    );
  }

  const teams = meQuery.data?.teams ?? [];
  const activeTeam =
    teams.find((t) => t.slug === teamSlug || t.id === teamSlug) ?? teams[0];

  if (!activeTeam) {
    navigate("/onboarding", { replace: true });
    return null;
  }

  const base = `/t/${activeTeam.slug}`;
  const navItems = [
    { to: `${base}/issues`, label: "Issues" },
    { to: `${base}/board`, label: "Board" },
    { to: `${base}/triage`, label: "Triage" },
    { to: `${base}/inbox`, label: "Inbox" },
    { to: `${base}/search`, label: "Search" },
    { to: `${base}/cycles`, label: "Cycles" },
    { to: `${base}/projects`, label: "Projects" },
    { to: `${base}/roadmap`, label: "Roadmap" },
    { to: `${base}/initiatives`, label: "Initiatives" },
    { to: `${base}/releases`, label: "Releases" },
    { to: `${base}/views`, label: "Views" },
    { to: `${base}/docs`, label: "Docs & Knowledge" },
    { to: `${base}/customers`, label: "Customers" },
    { to: `${base}/insights`, label: "Analytics" },
    { to: `${base}/agents`, label: "Coding Agents" },
    { to: `${base}/deleted`, label: "Recently Deleted" },
    { to: `${base}/account`, label: "Account & Privacy" },
    { to: `${base}/settings`, label: "Settings & Desktop" },
  ];

  return (
    <div className="flex h-screen bg-background text-foreground">
      <aside
        aria-label="Sidebar"
        className="flex w-56 shrink-0 flex-col border-r border-separator bg-surface"
      >
        <div className="flex items-center justify-between border-b border-separator px-3 py-3">
          <div className="flex items-center gap-2 min-w-0">
            <img
              alt="Verk"
              className="h-6 w-6 shrink-0 rounded-md"
              src="/icon.svg"
            />
            <span className="truncate font-semibold">{activeTeam.name}</span>
          </div>
          <button
            className="rounded-md px-1.5 py-1 text-xs text-muted hover:bg-default hover:text-foreground"
            onClick={toggleTheme}
            title="Toggle light/dark theme"
            type="button"
          >
            {dark ? "Light" : "Dark"}
          </button>
        </div>

        <div className="p-2">
          <button
            className="w-full rounded-md bg-accent px-3 py-1.5 text-left text-xs font-medium text-accent-foreground hover:opacity-90"
            onClick={() => {
              void invokeTauri("open_quick_capture").then((res) => {
                if (res === null) navigate("/quick-capture");
              });
            }}
            type="button"
          >
            + Quick Capture
          </button>
        </div>

        <nav className="flex-1 space-y-0.5 overflow-y-auto px-2 py-1">
          {navItems.map((item) => (
            <NavLink
              key={item.to}
              className={({ isActive }) =>
                `block rounded-md px-2.5 py-1.5 text-xs transition-colors ${
                  isActive
                    ? "bg-default font-medium text-foreground"
                    : "text-muted hover:bg-default/60 hover:text-foreground"
                }`
              }
              to={item.to}
            >
              {item.label}
            </NavLink>
          ))}
        </nav>

        <div className="border-t border-separator p-3 text-xs">
          <div className="truncate font-medium">
            {meQuery.data?.user.name || meQuery.data?.user.email}
          </div>
          <div className="mt-1 flex items-center justify-between text-muted">
            <span className="font-mono text-[11px]">{activeTeam.role}</span>
            <button
              className="rounded-md px-1.5 py-0.5 hover:bg-default hover:text-foreground"
              onClick={handleLogout}
              type="button"
            >
              Sign out
            </button>
          </div>
        </div>
      </aside>

      <main className="flex-1 overflow-y-auto bg-background">
        <Outlet context={{ team: activeTeam, user: meQuery.data?.user }} />
      </main>

      <CommandPalette onToggleTheme={toggleTheme} team={activeTeam} />
    </div>
  );
}