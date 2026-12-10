/**
 * Feature flags for staged rollouts. Each stage of the knowledge/phases/agent evolution is
 * reversible by flipping its flag off — no migration is ever required to back out.
 *
 * Production requires an explicit opt-IN (`VERK_<FLAG>=1`), so a deploy never turns
 * on a new surface silently. Development and test default to on (opt-out with `=0`)
 * so local environments and CI exercise the full product.
 */

function enabled(flag: string): boolean {
  const value = process.env[`VERK_${flag}`];

  return process.env.NODE_ENV === "production" ? value === "1" : value !== "0";
}

/** Knowledge workspace: spaces, page trees, lifecycle, grants, share links. */
export function knowledgeWorkspaceEnabled(): boolean {
  return enabled("KNOWLEDGE_WORKSPACE");
}

/** Project phases, feature planning, gates and baselines. */
export function phasesEnabled(): boolean {
  return enabled("PHASES");
}

/** Agent control plane: context snapshots, deltas, expanded proposals. */
export function agentContextEnabled(): boolean {
  return enabled("AGENT_CONTEXT");
}

/** Optional Hocuspocus/Yjs real-time collaboration. Off unless explicitly configured. */
export function realtimeCollaborationEnabled(): boolean {
  return process.env.VERK_COLLABORATION_URL !== undefined;
}

/** Public share links as a rollout surface (the per-workspace admin toggle still applies). */
export function publicSharingEnabled(): boolean {
  return enabled("PUBLIC_SHARING");
}
