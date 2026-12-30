import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, type Team, type User } from "../lib/api";

export type Planning = Partial<Record<"assigneeId" | "cycleId" | "projectId" | "milestoneId", string | null>>;
type Option = { id: string; name: string };
type Member = { userId: string; name: string | null; email: string };

export function IssuePlanning({ team, value, change, disabled }: {
  team: Team; value: Planning; change: (fields: Planning) => void; disabled: boolean;
}) {
  const base = "/api/teams/" + team.id;
  const me = useQueryClient().getQueryData<{ user: User }>(["me"])?.user;
  const projects = useQuery({
    queryKey: ["projects", team.id],
    queryFn: () => apiFetch<{ projects: Option[] }>(base + "/projects"),
  });
  const members = useQuery({
    queryKey: ["members", team.id],
    queryFn: () => apiFetch<{ members: Member[] }>(base + "/members"),
  });
  const cycles = useQuery({
    queryKey: ["cycles", team.id],
    queryFn: () => apiFetch<{ cycles: Option[] }>(base + "/cycles"),
    enabled: team.cyclesEnabled || !!value.cycleId,
  });
  const milestones = useQuery({
    queryKey: ["milestones", team.id, value.projectId],
    queryFn: () => apiFetch<{ milestones: Option[] }>(base + "/projects/" + value.projectId + "/milestones"),
    enabled: !!value.projectId,
  });
  function field(key: keyof Planning, label: string, options: Option[] | undefined, query: {
    isError: boolean; isLoading: boolean; refetch: () => Promise<unknown>;
  }, unavailable = false) {
    const current = value[key];
    return <div className="min-w-0">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-1 text-[11px] font-medium text-muted">
        {label}
        {key === "assigneeId" && me && me.id !== current && (
          <button type="button" disabled={disabled} className="text-accent hover:underline"
            onClick={() => change({ assigneeId: me.id })}>Assign to me</button>
        )}
      </div>
      <select aria-label={label} value={current ?? ""} disabled={disabled || unavailable || !options}
        className="h-7 w-full min-w-0 rounded-md border border-separator bg-field-background px-1.5 text-xs text-foreground"
        onChange={event => change({ [key]: event.target.value || null, ...(key === "projectId" ? { milestoneId: null } : {}) })}>
        <option value="">{unavailable ? "Select project first" : query.isLoading ? "Loading…" : query.isError ? "Unavailable" : key === "assigneeId" ? "Unassigned" : "None"}</option>
        {current && !options?.some(o => o.id === current) &&
          <option value={current}>{query.isLoading ? "Loading…" : "Current selection unavailable"}</option>}
        {options?.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
      </select>
      {query.isError && <button type="button" className="text-xs text-danger" onClick={() => void query.refetch()}>Retry loading {label}</button>}
    </div>;
  }
  return <div className="grid min-w-0 grid-cols-2 gap-2">
    {field("projectId", "Project", projects.data?.projects, projects)}
    {field("assigneeId", "Assignee", members.data?.members.map(m => ({ id: m.userId, name: m.name || m.email })), members)}
    {field("milestoneId", "Milestone", milestones.data?.milestones, milestones, !value.projectId)}
    {(team.cyclesEnabled || value.cycleId) && field("cycleId", "Cycle", cycles.data?.cycles, cycles)}
  </div>;
}
