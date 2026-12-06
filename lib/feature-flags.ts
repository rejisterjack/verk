/**
 * Feature flags for staged rollouts. Each stage of the knowledge/phases/agent evolution is
 * reversible by flipping its flag to "0" — no migration is ever required to back out.
 * Flags default to enabled; entry points that do not exist yet are simply unaffected.
 */

function enabled(flag: string): boolean {
  return process.env[`VERK_${flag}`] !== "0";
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
