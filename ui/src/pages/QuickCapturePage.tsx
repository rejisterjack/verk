import { type FormEvent, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { userMessage, apiFetch, type Team } from "../lib/api";
import {
  IconArrowRight,
  IconCheck,
  IconPlus,
  PRIORITIES,
  PriorityIcon,
  priorityLabel,
} from "../components/Icons";
import { Button, Kbd } from "../components/UI";

export function QuickCapturePage() {
  const navigate = useNavigate();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState("MEDIUM");
  const [error, setError] = useState("");
  const [teamId, setTeamId] = useState("");
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const me = useQuery({
    queryKey: ["me"],
    queryFn: () => apiFetch<{ teams: Team[] }>("/api/auth/me"),
  });

  const team = me.data?.teams.find((t) => t.id === teamId) ?? me.data?.teams[0];

  const submitIssue = async () => {
    if (!team || !title.trim() || busy) return;
    setBusy(true);
    setError("");
    setSaved(null);
    try {
      const res = await apiFetch<{ issue: { identifier: string } }>(
        `/api/teams/${team.id}/issues`,
        {
          method: "POST",
          body: JSON.stringify({ title: title.trim(), description, priority, status: "TODO" }),
        },
      );
      setSaved(res.issue.identifier);
      setTitle("");
      setDescription("");
    } catch (error) {
      setError(userMessage(error, "Couldn’t create the issue. Try again."));
    } finally {
      setBusy(false);
    }
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submitIssue();
  };

  return (
    <main className="verk-scroll-thin flex h-full min-h-0 flex-1 flex-col items-center overflow-y-auto bg-surface p-2">
      <div className="animate-verk-rise my-auto w-full max-w-lg overflow-hidden rounded-xl border border-separator bg-overlay shadow-popover">
        {/* Composer Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-separator bg-surface/60 px-4 py-2.5">
          <div className="flex items-center gap-2">
            <img alt="Verk" className="h-4 w-4 rounded-md" src="/icon.svg" />
            <h1 className="text-[13px] font-semibold text-foreground">Quick capture</h1>
            {team && (
              <select
                className="max-w-32 rounded-md border border-separator bg-background p-1 text-[12px]"
                aria-label="Team"
                value={team.id}
                onChange={(e) => {
                  setTeamId(e.target.value);
                  setSaved(null);
                }}
              >
                {me.data?.teams.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            )}
          </div>
          {team && (
            <button
              className="inline-flex items-center gap-1 text-[11px] font-medium text-muted hover:text-foreground"
              onClick={() => navigate(`/t/${team.slug}/issues`)}
              type="button"
            >
              <span>Open team</span>
              <IconArrowRight size={11} />
            </button>
          )}
        </div>

        {error && (
          <p role="alert" className="bg-danger-soft p-2 text-danger-soft-foreground">
            {error}
          </p>
        )}
        {!team && !me.isLoading && (
          <Button className="m-4" onClick={() => navigate(me.data ? "/onboarding" : "/login")}>
            {me.data ? "Create a team" : "Sign in"}
          </Button>
        )}
        <form
          className="p-4"
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
              e.preventDefault();
              void submitIssue();
            }
          }}
          onSubmit={onSubmit}
        >
          <input
            aria-label="Issue title"
            autoFocus
            className="w-full bg-transparent text-[16px] font-semibold tracking-tight text-foreground placeholder:text-muted focus:outline-none"
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Issue title…"
            required
            value={title}
          />
          <textarea
            aria-label="Issue details"
            className="mt-3 h-24 w-full resize-none bg-transparent text-[13px] leading-relaxed text-foreground placeholder:text-muted focus:outline-none"
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Add a description…"
            value={description}
          />

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-separator/70 pt-3">
            <div className="flex items-center gap-2">
              <div className="inline-flex items-center gap-1.5 rounded-md border border-separator bg-field-background px-2 py-1">
                <PriorityIcon priority={priority} size={13} />
                <select
                  aria-label="Priority"
                  className="bg-transparent text-[12px] font-medium text-foreground focus:outline-none"
                  onChange={(e) => setPriority(e.target.value)}
                  value={priority}
                >
                  {PRIORITIES.map((p) => (
                    <option key={p} value={p}>
                      {priorityLabel(p)}
                    </option>
                  ))}
                </select>
              </div>
              <span className="hidden items-center gap-1 text-[11px] text-muted sm:inline-flex">
                <Kbd>⌘</Kbd>
                <Kbd>↵</Kbd> to save
              </span>
            </div>

            <Button
              disabled={!team || !title.trim()}
              loading={busy}
              size="md"
              type="submit"
              variant="primary"
            >
              <IconPlus size={13} />
              Create issue
            </Button>
          </div>
        </form>

        {saved && (
          <div className="flex items-center justify-between border-t border-success/25 bg-success-soft px-4 py-2 text-[12px] font-medium text-success-soft-foreground">
            <span className="flex items-center gap-1.5">
              <IconCheck size={13} />
              Created <code className="font-mono font-semibold">{saved}</code>
            </span>
            {team && (
              <button
                className="underline hover:opacity-80"
                onClick={() => navigate(`/t/${team.slug}/issues`)}
                type="button"
              >
                View issues
              </button>
            )}
          </div>
        )}
      </div>
    </main>
  );
}