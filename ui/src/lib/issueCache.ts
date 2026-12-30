import type { QueryClient } from "@tanstack/react-query";
import type { Issue } from "./api";

type Page = { issues: Issue[] };

export function reconcileIssue(client: QueryClient, teamId: string, id?: string) {
  for (const name of ["issues", "project-issues", "today", "my-issues", "cycles", "issue-detail", "search", "cmdk-search"]) {
    void client.invalidateQueries({ queryKey: [name, teamId] });
  }
  if (id) void client.invalidateQueries({ queryKey: ["activity", teamId, id] });
}

// Keep confirmed writes visible while the network catches up. Never infer
// membership in full-text results, hierarchy pickers or later pages.
export function confirmIssue(client: QueryClient, issue: Issue, created = false) {
  const { teamId } = issue;
  for (const query of client.getQueryCache().findAll({
    predicate: ({ queryKey: [kind, team] }) =>
      team === teamId && (kind === "issues" || kind === "project-issues" || kind === "issue-detail"),
  })) {
    const key = query.queryKey;
    if (key[0] === "issue-detail") {
      if (!query.state.data) continue;
      const old = query.state.data as { issue: Issue };
      if (old.issue.id !== issue.id || old.issue.revision > issue.revision) continue;
      void client.cancelQueries({ queryKey: key, exact: true });
      client.setQueryData(key, { ...old, issue });
      continue;
    }
    const previous = (query.state.data as Page | undefined) ?? { issues: [] };
    const existing = previous.issues?.find(row => row.id === issue.id);
    if (existing && existing.revision > issue.revision) continue;
    const [, , status, priority, search, archived, roots, parent, page] = key;
    const [, , projectId, projectPage] = key;
    const project = key[0] === "project-issues";
    if (!project && key.length !== 9) continue;
    const matches = project
      ? projectId === issue.projectId && !issue.archivedAt
      : (!status || status === issue.status) && (!priority || priority === issue.priority)
        && (archived || !issue.archivedAt) && (!roots || !issue.parentId)
        && (!parent || parent === issue.parentId);
    const insert = project ? projectPage === 0 : created && !search && page === 0;
    if (!existing && !(matches && insert)) continue;
    void client.cancelQueries({ queryKey: key, exact: true });
    const issues = !matches ? previous.issues.filter(row => row.id !== issue.id)
      : existing ? previous.issues.map(row => row.id === issue.id ? issue : row)
      : [issue, ...previous.issues];
    client.setQueryData(key, { ...previous, issues });
  }
  reconcileIssue(client, teamId, issue.id);
}
