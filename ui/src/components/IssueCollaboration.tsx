import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, type Team } from "../lib/api";
import { useReportError } from "./Toast";
import { Button } from "./UI";

type Person = {
  userId: string;
  name: string | null;
  self: boolean;
  watching: boolean;
  assignee: boolean;
  creator: boolean;
  commented: boolean;
};
type Link = { id: string; url: string; title: string; checkStatus: string; deployStatus: string };
function webUrl(value: string) {
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

export function IssueCollaboration({
  team,
  issueId,
  editable,
}: {
  team: Team;
  issueId: string;
  editable: boolean;
}) {
  const base = `/api/teams/${team.id}/issues/${issueId}`;
  const client = useQueryClient();
  const report = useReportError();
  const [url, setUrl] = useState("");
  const [title, setTitle] = useState("");
  const people = useQuery({
    queryKey: ["participants", base],
    queryFn: () => apiFetch<{ people: Person[]; subscribed: boolean }>(base + "/subscribe"),
    refetchInterval: 30000,
  });
  const presence = useQuery({
    queryKey: ["presence", base],
    queryFn: () => apiFetch<{ viewers: Person[] }>(base + "/presence", { method: "POST" }),
    refetchInterval: 25000,
    retry: false,
    gcTime: 0,
  });
  const links = useQuery({
    queryKey: ["issue-links", base],
    queryFn: () => apiFetch<{ links: Link[] }>(base + "/links"),
  });
  const subscribe = useMutation({
    mutationFn: (subscribed: boolean) =>
      apiFetch(base + "/subscribe", { method: "POST", body: JSON.stringify({ subscribed }) }),
    onSuccess: () => client.invalidateQueries({ queryKey: ["participants", base] }),
    onError: report,
  });
  const edit = useMutation({
    mutationFn: (id?: string) =>
      id
        ? apiFetch(base + "/links/" + encodeURIComponent(id), { method: "DELETE" })
        : apiFetch(base + "/links", { method: "POST", body: JSON.stringify({ url, title }) }),
    onSuccess: (_, id) => {
      if (!id) {
        setTitle("");
        setUrl("");
      }
      return client.invalidateQueries({ queryKey: ["issue-links", base] });
    },
    onError: report,
  });
  const others = presence.isError ? [] : (presence.data?.viewers.filter((p) => !p.self) ?? []);
  const attached = links.data?.links ?? [];
  return (
    <section aria-label="Issue collaboration" className="space-y-2 border-t border-separator pt-3 text-xs">
      <div className="flex items-center justify-between gap-2">
        <span className="text-muted" aria-live="polite">
          {others.length
            ? "Viewing now · " + others.map((p) => p.name || "Teammate").join(", ")
            : presence.isError
              ? "Presence unavailable"
              : "Participants"}
        </span>
        {people.data && (
          <Button
            size="sm"
            variant="secondary"
            disabled={subscribe.isPending}
            onClick={() => subscribe.mutate(!people.data.subscribed)}
          >
            {people.data.subscribed ? "Unsubscribe" : "Subscribe"}
          </Button>
        )}
      </div>
      {people.isError && (
        <button type="button" className="text-danger" onClick={() => void people.refetch()}>
          Couldn’t load participants. Retry
        </button>
      )}
      {people.isLoading && <p role="status" className="text-muted">Loading participants…</p>}
      {people.data && <details>
        <summary className="cursor-pointer text-muted">
          {people.data?.people.length ?? 0} {people.data?.people.length === 1 ? "participant" : "participants"} ·{" "}
          {people.data?.people.filter((p) => p.watching).length ?? 0} watching
        </summary>
        {people.data?.people.map((p) => (
          <div className="flex justify-between gap-2 py-1" key={p.userId}>
            <span>{p.self ? "You" : p.name || "Teammate"}</span>
            <span className="text-muted">
              {[
                p.creator && "Creator",
                p.assignee && "Assignee",
                p.commented && "Commented",
                p.watching && "Watching",
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </div>
        ))}
      </details>}
      <details>
        <summary className="cursor-pointer text-muted">Links{links.data ? " (" + attached.length + ")" : links.isLoading ? " · Loading…" : ""}</summary>
        {links.isError && (
          <button type="button" className="text-danger" onClick={() => void links.refetch()}>
            Couldn’t load links. Retry
          </button>
        )}
        {attached.map((l) => {
          const parsed = webUrl(l.url);
          return (
            <div key={l.id} className="flex items-center justify-between gap-2 py-1">
              {parsed ? (
                <a
                  target="_blank"
                  rel="noopener noreferrer"
                  title={l.url}
                  href={parsed.href}
                  className="truncate text-accent hover:underline"
                >
                  {l.title || parsed.href}
                  <span className="block text-muted">
                    {[parsed.hostname, l.checkStatus, l.deployStatus].filter(Boolean).join(" · ")}
                  </span>
                </a>
              ) : (
                <span className="text-warning">Unsupported address</span>
              )}
              {editable && (
                <button
                  type="button"
                  disabled={edit.isPending}
                  className="text-danger"
                  aria-label={"Remove " + l.title}
                  onClick={() => edit.mutate(l.id)}
                >
                  Remove
                </button>
              )}
            </div>
          );
        })}
        {editable && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!edit.isPending && webUrl(url)) edit.mutate(undefined);
            }}
            className="mt-2 grid gap-2"
          >
            <input
              type="url"
              className="rounded-md border border-separator bg-surface p-2"
              placeholder="https://…"
              aria-label="Link address"
              maxLength={4096}
              required
              value={url}
              disabled={edit.isPending}
              onChange={(e) => setUrl(e.target.value)}
            />
            <input
              className="rounded-md border border-separator bg-surface p-2"
              placeholder="Label (optional)"
              aria-label="Link label"
              value={title}
              disabled={edit.isPending}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={256}
            />
            {url && !webUrl(url) && (
              <span className="text-warning">Enter an HTTP or HTTPS address without credentials.</span>
            )}
            <Button type="submit" variant="secondary" disabled={edit.isPending || !webUrl(url)} size="sm">
              Add link
            </Button>
          </form>
        )}
      </details>
    </section>
  );
}
