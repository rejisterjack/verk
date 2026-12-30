import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, userMessage, type Issue, type Team } from "../lib/api";
import { confirmIssue } from "../lib/issueCache";
import { IssueComposer } from "./IssueComposer";
import { Button, LoadError } from "./UI";
import { statusLabel } from "./Icons";
import { useToast } from "./Toast";

export function ProjectIssues({ team, projectId }: { team: Team; projectId: string }) {
  const [creating, setCreating] = useState(false);
  const [ref, setRef] = useState("");
  const [page, setPage] = useState(0);
  const { toast } = useToast();
  const client = useQueryClient();
  const base = "/api/teams/" + team.id + "/issues";
  const query = useQuery({
    queryKey: ["project-issues", team.id, projectId, page],
    queryFn: () => apiFetch<{ issues: Issue[] }>(base + "?projectId=" + encodeURIComponent(projectId) + "&limit=11&offset=" + (10 * page)),
  });
  const link = useMutation({
    mutationFn: async () => {
      const { issue } = await apiFetch<{ issue: Issue }>(base + "/" + encodeURIComponent(ref.trim()));
      if (issue.archivedAt) return "Restore this issue before linking it.";
      if (issue.projectId === projectId) return "Already linked to this project.";
      if (issue.projectId) return "This issue belongs to another project. Open it to change its project.";
      const result = await apiFetch<{ issue: Issue }>(base + "/" + issue.id, {
        method: "PATCH", ifMatchRevision: issue.revision, body: JSON.stringify({ projectId }),
      });
      confirmIssue(client, result.issue);
      setRef("");
      setPage(0);
      toast({ title: "Linked " + result.issue.identifier, tone: "success" });
      return null;
    },
  });
  const rows = query.data?.issues ?? [];
  const editable = team.role !== "GUEST";
  return <section aria-label="Project issues" className="space-y-2 text-xs">
    <div className="flex items-center justify-between">
      <h3 className="font-semibold">Issues</h3>
      {editable && <Button size="xs" onClick={() => setCreating(true)}>New issue</Button>}
    </div>
    {query.isError ? <LoadError query={query} /> : query.isFetching &&
      <p role="status">{query.data ? "Refreshing issues…" : "Loading issues…"}</p>}
    {query.isSuccess && !query.isFetching && !rows.length && <p className="text-muted">{page ? "No more issues." : "No issues linked yet."}</p>}
    {rows.slice(0, 10).map(issue => <Link key={issue.id} to={"/t/" + team.slug + "/issues?issue=" + issue.id}
      className="flex items-center gap-2 rounded-md bg-overlay p-2 hover:bg-default">
      <span className="font-mono text-muted">{issue.identifier}</span>
      <span className="min-w-0 flex-1 truncate">{issue.title}</span>
      <span className="text-muted">{statusLabel(issue.status)}</span>
    </Link>)}
    {(page > 0 || rows.length > 10) && <div className="flex gap-2">
      <Button size="xs" disabled={!page} onClick={() => setPage(page - 1)}>Previous</Button>
      <Button size="xs" disabled={rows.length <= 10} onClick={() => setPage(page + 1)}>Next</Button>
    </div>}
    {editable && <form className="flex gap-2" onSubmit={e => {
      e.preventDefault();
      if (ref.trim() && !link.isPending) link.mutate();
    }}>
      <input className="h-7 min-w-0 flex-1 rounded-md border border-separator bg-field-background px-2"
        aria-label="Existing issue key" placeholder={team.key + "-123"} value={ref} disabled={link.isPending}
        required pattern="[A-Za-z0-9]+-[0-9]+" onChange={e => { setRef(e.target.value); link.reset(); }} />
      <Button type="submit" size="sm" loading={link.isPending} disabled={!ref.trim()}>Link issue</Button>
    </form>}
    {(link.isError || link.data) && <p role="alert" className="text-danger">{link.data || userMessage(link.error)}</p>}
    {creating && <IssueComposer team={team} status="TODO" projectId={projectId} close={() => setCreating(false)} />}
  </section>;
}
