/**
 * Feature flags for staged surfaces. Each surface can be switched off by flipping its
 * flag — no migration is ever required to back out.
 *
 * Every flag is opt-OUT in every environment (ADR 0011): the product ships complete,
 * and `VERK_<FLAG>=0` is the kill switch an operator keeps for a bad rollout.
 * Before GA these were opt-in in production (ADR 0010).
 */

function enabled(flag: string): boolean {
  return process.env[`VERK_${flag}`] !== "0";
}

/**
 * Surfaces that overlap Linear's own (project milestones, Docs) are opt-IN: on only when the
 * variable is exactly "1" (ADR 0017). Everything else stays opt-out as above.
 */
function optedIn(flag: string): boolean {
  return process.env[`VERK_${flag}`] === "1";
}

/** Knowledge workspace: spaces, page trees, lifecycle, grants, share links. Off by default. */
export function knowledgeWorkspaceEnabled(): boolean {
  return optedIn("KNOWLEDGE_WORKSPACE");
}

/** Project phases, feature planning, gates and baselines. Off by default. */
export function phasesEnabled(): boolean {
  return optedIn("PHASES");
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
