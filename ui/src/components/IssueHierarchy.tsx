import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, type Issue, type Team } from "../lib/api";
import { Button } from "./UI";
import { useReportError } from "./Toast";

export function IssueHierarchy({
  team,
  issue,
  open,
  update,
}: {
  team: Team;
  issue: Issue;
  open: (issue: Issue) => void;
  update: (issue: Issue) => void;
}) {
  const base = "/api/teams/" + team.id + "/issues";
  const qc = useQueryClient();
  const report = useReportError();
  const [expanded, setExpanded] = useState(false);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const parent = useQuery({
    queryKey: ["issue-detail", team.id, issue.parentId],
    enabled: !!issue.parentId,
    retry: false,
    queryFn: () => apiFetch<{ issue: Issue }>(base + "/" + encodeURIComponent(issue.parentId!)),
  });
  const children = useQuery({
    queryKey: ["issues", team.id, "children", issue.id, page],
    enabled: expanded,
    queryFn: () =>
      apiFetch<{ issues: Issue[] }>(base + "?parentId=" + issue.id + "&limit=21&offset=" + page * 20),
  });
  const options = useQuery({
    queryKey: ["issues", team.id, "parents", search],
    enabled: expanded && !!search.trim(),
    queryFn: () =>
      apiFetch<{ issues: Issue[] }>(base + "?search=" + encodeURIComponent(search) + "&limit=10"),
  });
  const change = useMutation({
    mutationFn: (parentId: string | null) =>
      apiFetch<{ issue: Issue }>(base + "/" + issue.id, {
        method: "PATCH",
        body: JSON.stringify({ parentId }),
        ifMatchRevision: issue.revision,
      }),
    onSuccess: ({ issue: updated }) => {
      update(updated);
      setSearch("");
      qc.setQueryData(["issue-detail", team.id, issue.id], { issue: updated });
      void qc.invalidateQueries({ queryKey: ["issues", team.id] });
      void qc.invalidateQueries({ queryKey: ["activity", team.id, issue.id] });
    },
    onError: report,
  });
  const editable = team.role !== "GUEST" && !issue.archivedAt;
  return (
    <section className="my-3 space-y-2 text-xs" aria-label="Issue hierarchy">
      {issue.parentId && (
        <div className="flex items-center justify-between gap-2">
          {parent.data && !parent.isError ? (
            <button type="button" className="truncate text-accent" onClick={() => open(parent.data.issue)}>
              Parent · {parent.data.issue.identifier} {parent.data.issue.title}
            </button>
          ) : (
            <span className="text-muted">{parent.isError ? "Parent unavailable" : "Loading parent…"}</span>
          )}
          {editable && (
            <Button
              size="xs"
              variant="secondary"
              disabled={change.isPending}
              onClick={() => change.mutate(null)}
            >
              Make top-level
            </Button>
          )}
        </div>
      )}
      <button
        type="button"
        className="text-muted hover:text-foreground"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        {expanded ? "Hide hierarchy" : "Subissues and parent"}
      </button>
      {expanded && (
        <div className="space-y-2 rounded-lg border border-separator bg-surface p-3">
          <h3 className="font-medium">Subissues</h3>
          {children.isError ? (
            <button className="text-danger" onClick={() => void children.refetch()}>
              Couldn’t load subissues. Retry
            </button>
          ) : (
            children.data?.issues.length === 0 && <span className="text-muted">No open subissues</span>
          )}
          {children.data?.issues.slice(0, 20).map((child) => (
            <button
              key={child.id}
              className="block w-full truncate text-left text-accent"
              onClick={() => open(child)}
            >
              {child.identifier} · {child.title}
            </button>
          ))}
          {(page > 0 || (children.data?.issues.length ?? 0) > 20) && (
            <div className="flex gap-2">
              <Button size="xs" disabled={!page} onClick={() => setPage(page - 1)}>
                Previous
              </Button>
              <Button
                size="xs"
                disabled={(children.data?.issues.length ?? 0) <= 20}
                onClick={() => setPage(page + 1)}
              >
                More
              </Button>
            </div>
          )}
          {editable && (
            <>
              <label className="block">
                Choose a parent
                <input
                  className="mt-1 w-full rounded-md border border-separator bg-background p-2"
                  placeholder="Search by title or issue key"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </label>
              {options.isError && <span className="text-danger">Parent search unavailable</span>}
              {search &&
                options.data?.issues
                  .filter((p) => p.id !== issue.id && p.id !== issue.parentId)
                  .map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      className="block w-full truncate text-left text-accent"
                      disabled={change.isPending}
                      onClick={() => change.mutate(p.id)}
                    >
                      Set parent · {p.identifier} {p.title}
                    </button>
                  ))}
            </>
          )}
        </div>
      )}
    </section>
  );
}

export function DescriptionEditor({ value, change }: { value: string; change: (value: string) => void }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  function format(before: string, after: string, sample: string) {
    const field = ref.current;
    if (!field) return;
    const start = field.selectionStart,
      end = field.selectionEnd;
    const selection = value.slice(start, end) || sample;
    change(value.slice(0, start) + before + selection + after + value.slice(end));
    requestAnimationFrame(() => {
      field.focus();
      field.setSelectionRange(start + before.length, start + before.length + selection.length);
    });
  }
  return (
    <div className="rounded-lg border border-separator bg-field-background focus-within:border-accent">
      <div
        className="flex flex-wrap gap-1 border-b border-separator p-1"
        role="toolbar"
        aria-label="Description formatting"
      >
        {(
          [
            ["Bold", "**", "**", "text"],
            ["Italic", "*", "*", "text"],
            ["Code", "`", "`", "code"],
            ["Link", "[", "](https://)", "label"],
            ["List", "- ", "", "item"],
          ] as const
        ).map(([label, a, b, text]) => (
          <Button type="button" size="xs" variant="ghost" key={label} onClick={() => format(a, b, text)}>
            {label}
          </Button>
        ))}
      </div>
      <textarea
        ref={ref}
        aria-label="Issue description"
        className="block h-28 w-full resize-y bg-transparent p-3 text-sm text-foreground placeholder:text-muted focus:outline-none"
        value={value}
        onChange={(e) => change(e.target.value)}
        placeholder="Add a description…"
      />
    </div>
  );
}
