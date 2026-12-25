import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { apiFetch, type Team } from "../lib/api";

export function CommandPalette({
  team,
  onToggleTheme,
}: {
  team: Team;
  onToggleTheme: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const navigate = useNavigate();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((prev) => !prev);
      } else if (e.key === "Escape") {
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    const onNativeOpen = () => setOpen(true);
    window.addEventListener("verk:command-palette", onNativeOpen);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("verk:command-palette", onNativeOpen);
    };
  }, []);

  const searchQuery = useQuery({
    queryKey: ["cmdk-search", team.id, q],
    enabled: open && q.trim().length > 0,
    queryFn: () =>
      apiFetch<{
        results: Array<{
          id: string;
          kind: string;
          identifier?: string;
          title: string;
        }>;
      }>(`/api/teams/${team.id}/search?q=${encodeURIComponent(q)}&limit=8`),
  });

  if (!open) return null;

  const base = `/t/${team.slug}`;
  const commands = [
    { label: "Go to Issues", action: () => navigate(`${base}/issues`) },
    { label: "Go to Board", action: () => navigate(`${base}/board`) },
    { label: "Go to Triage Queue", action: () => navigate(`${base}/triage`) },
    { label: "Go to Inbox", action: () => navigate(`${base}/inbox`) },
    { label: "Go to Cycles", action: () => navigate(`${base}/cycles`) },
    { label: "Go to Projects", action: () => navigate(`${base}/projects`) },
    { label: "Go to Docs & Knowledge", action: () => navigate(`${base}/docs`) },
    { label: "Go to Customers", action: () => navigate(`${base}/customers`) },
    { label: "Go to Coding Agents", action: () => navigate(`${base}/agents`) },
    { label: "Go to Settings & Desktop", action: () => navigate(`${base}/settings`) },
    { label: "Open Quick Capture", action: () => navigate("/quick-capture") },
    { label: "Toggle Light / Dark Theme", action: onToggleTheme },
  ].filter((c) => c.label.toLowerCase().includes(q.trim().toLowerCase()));

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-foreground/25 pt-24 backdrop-blur-xs">
      <div className="w-full max-w-lg overflow-hidden rounded-xl border border-separator bg-overlay shadow-xl">
        <div className="flex items-center border-b border-separator px-3">
          <input
            autoFocus
            className="w-full bg-transparent py-3 text-sm text-foreground focus:outline-none"
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search issues or type a command… (Esc to close)"
            value={q}
          />
          <span className="font-mono text-[11px] text-muted">ESC</span>
        </div>

        <div className="max-h-80 overflow-y-auto p-2">
          {(searchQuery.data?.results ?? []).length > 0 && (
            <div className="mb-2">
              <div className="px-2 py-1 text-[11px] font-semibold text-muted">
                Search Results (FTS5)
              </div>
              {(searchQuery.data?.results ?? []).map((hit) => (
                <button
                  key={hit.id}
                  className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-xs hover:bg-default"
                  onClick={() => {
                    setOpen(false);
                    navigate(`${base}/issues`);
                  }}
                  type="button"
                >
                  <span className="rounded-full bg-surface px-1.5 py-0.5 font-mono text-[10px] text-muted">
                    {hit.identifier ?? hit.kind}
                  </span>
                  <span className="truncate font-medium text-foreground">
                    {hit.title}
                  </span>
                </button>
              ))}
            </div>
          )}

          <div className="px-2 py-1 text-[11px] font-semibold text-muted">
            Commands
          </div>
          {commands.map((cmd) => (
            <button
              key={cmd.label}
              className="block w-full rounded-md px-2.5 py-2 text-left text-xs text-foreground hover:bg-default"
              onClick={() => {
                setOpen(false);
                cmd.action();
              }}
              type="button"
            >
              {cmd.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}