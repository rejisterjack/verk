import { apiFetch, type Team, VerkApiError } from "./api";

type Destination = {
  target: string;
  workspaceSlug?: string;
  identifier?: string;
  teamKey?: string;
  tail?: string;
  search: string;
  hash: string;
};

const resources: Record<string, [string, string]> = {
  projects: ["projects", "project"], docs: ["documents", "document"],
  cycles: ["cycles", "cycle"], views: ["views", "view"], initiatives: ["initiatives", "initiative"],
};

const aliases = new Map([
  ["issue", "issues"], ["project", "projects"], ["cycle", "cycles"], ["view", "views"],
  ["document", "docs"], ["documents", "docs"], ["initiative", "initiatives"],
]);
const sections = new Set(["issues", "board", "triage", "inbox", "search", "cycles", "projects",
  "roadmap", "initiatives", "releases", "my-issues", "views", "docs", "customers", "insights", "settings"]);

export async function workspaceLink(
  { target, workspaceSlug, identifier, teamKey, tail, search, hash }: Destination,
  signal: AbortSignal,
): Promise<string | null> {
  const me = await apiFetch<{ teams: Team[]; workspaces: { id: string; slug: string }[] }>(
    "/api/auth/me", { signal },
  );
  const query = new URLSearchParams(search);
  let teams = me.teams;
  if (workspaceSlug) {
    const matches = me.workspaces.filter(w => w.slug === workspaceSlug || w.id === workspaceSlug);
    if (matches.length !== 1) return null;
    teams = teams.filter(t => t.workspaceId === matches[0].id);
  }
  const parts = tail?.split("/").filter(Boolean) ?? [];
  if (teamKey) {
    const key = teamKey.toLowerCase();
    teams = teams.filter(t => t.key.toLowerCase() === key || t.slug.toLowerCase() === key || t.id === teamKey);
    if (teams.length !== 1) return null;
    const section = parts.shift() ?? "issues";
    target = aliases.get(section) ?? section;
    if (!sections.has(target)) return null;
    if (target === "issues" && parts.length) identifier = parts.shift();
  }
  if (identifier) {
    const match = /^([a-z0-9_]+)-[1-9]\d*$/i.exec(identifier);
    if (!match) return null;
    teams = teams.filter(t => t.key.toLowerCase() === match[1].toLowerCase());
    if (teams.length !== 1) return null;
    target = "issues";
    query.set("issue", identifier.toUpperCase());
  }
  let team = teams[0];
  if (!team) return workspaceSlug || teamKey || identifier ? null : "/onboarding";

  const id = parts.shift();
  if (id && target === "my-issues") {
    if (!["assigned", "created", "subscribed", "activity"].includes(id)) return null;
    target += "/" + id;
  } else if (id && target === "settings") {
    query.set("tab", id);
  } else if (id && resources[target]) {
    const [collection, param] = resources[target];
    // Only use lists scoped to this user's memberships and document grants.
    // Resolve serially to avoid downloading many teams' contents in parallel.
    let owner: Team | undefined;
    for (const candidate of teams) {
      try {
        const response = await apiFetch<Record<string, { id: string }[]>>(
          "/api/teams/" + encodeURIComponent(candidate.id) + "/" + collection, { signal },
        );
        if (response[collection].some(item => item.id === id)) {
          if (owner) return null;
          owner = candidate;
        }
      } catch (error) {
        if (!(error instanceof VerkApiError && [403, 404].includes(error.status))) throw error;
      }
    }
    if (!owner) return null;
    team = owner;
    query.set(param, id);
  }
  return "/t/" + encodeURIComponent(team.slug) + "/" + target + (query.size ? "?" + query : "") + hash;
}
