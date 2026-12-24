import { type FormEvent, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiFetch, type Team } from "../lib/api";

export function QuickCapturePage() {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState("MEDIUM");
  const [saved, setSaved] = useState<string | null>(null);

  const me = useQuery({
    queryKey: ["me"],
    queryFn: () => apiFetch<{ teams: Team[] }>("/api/auth/me"),
  });

  const team = me.data?.teams[0];

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!team || !title.trim()) return;
    const res = await apiFetch<{ issue: { identifier: string } }>(
      `/api/teams/${team.id}/issues`,
      {
        method: "POST",
        body: JSON.stringify({ title, description, priority, status: "TODO" }),
      },
    );
    setSaved(`Created ${res.issue.identifier}`);
    setTitle("");
    setDescription("");
  };

  return (
    <div className="flex min-h-screen flex-col justify-between bg-overlay p-4">
      <div>
        <div className="flex items-center justify-between">
          <h1 className="text-sm font-semibold">Quick Capture</h1>
          <span className="font-mono text-[11px] text-muted">
            {team ? team.name : "Sign in first"}
          </span>
        </div>
        <form className="mt-3 space-y-3" onSubmit={onSubmit}>
          <input
            autoFocus
            className="w-full rounded-md border border-separator bg-background px-3 py-2 text-sm focus:border-accent focus:outline-none"
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Issue title…"
            required
            value={title}
          />
          <textarea
            className="h-28 w-full resize-none rounded-md border border-separator bg-background px-3 py-2 text-xs focus:border-accent focus:outline-none"
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Optional details (Markdown supported)…"
            value={description}
          />
          <div className="flex items-center justify-between">
            <select
              className="rounded-md border border-separator bg-background px-2 py-1.5 text-xs"
              onChange={(e) => setPriority(e.target.value)}
              value={priority}
            >
              <option value="URGENT">Urgent</option>
              <option value="HIGH">High</option>
              <option value="MEDIUM">Medium</option>
              <option value="LOW">Low</option>
              <option value="NONE">No priority</option>
            </select>
            <button
              className="rounded-md bg-accent px-4 py-1.5 text-xs font-medium text-accent-foreground hover:opacity-90"
              disabled={!team}
              type="submit"
            >
              Capture Issue
            </button>
          </div>
        </form>
        {saved && <p className="mt-3 text-xs font-medium text-success">{saved}</p>}
      </div>
    </div>
  );
}