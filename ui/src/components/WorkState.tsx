import { Badge } from "./UI";
import { type AgentClaim, type AgentResult, changedRequirements, failedChecks } from "../lib/agentResults";

export type StatusData = {
  issues: { blockedIds: string[] };
  claims: AgentClaim[];
  results: AgentResult[];
};

type State = { claim?: AgentClaim; result?: AgentResult; blocked?: boolean };
export function statesByIssue(data: StatusData | undefined) {
  const map = new Map<string, State>();
  if (!data) return map;
  for (const id of data.issues.blockedIds ?? []) map.set(id, { blocked: true });
  const seen = new Set<string>();
  for (const result of data.results) {
    if (seen.has(result.issueId)) continue;
    seen.add(result.issueId);
    const current = map.get(result.issueId);
    if (current?.result || (result.status !== "pending" && !failedChecks(result))) continue;
    map.set(result.issueId, { ...current, result });
  }
  for (const claim of data.claims) {
    map.set(claim.issueId, { blocked: claim.blocked || map.get(claim.issueId)?.blocked, claim });
  }
  return map;
}

export function statusLocked(state?: State) {
  return !!state?.claim || state?.result?.status === "pending";
}

export function WorkState({ state, compact = false }: { state?: State; compact?: boolean }) {
  if (!state) return null;
  const { claim, result, blocked } = state;
  const changed = claim?.contextChanged || (result?.status === "pending" && changedRequirements(result));
  const failed = result && failedChecks(result);
  const agent = claim?.agentName || result?.agentName;
  const labels = [
    blocked && "Blocked",
    changed && "Requirements changed",
    failed && "Checks failed",
    result?.status === "pending" && "Needs review",
    claim && "Active",
    agent,
  ]
    .filter(Boolean)
    .join(" · ");
  if (!labels) return null;
  const tone = failed ? "danger" : blocked || changed ? "warning" : "accent";
  return (
    <span
      title={labels}
      className={compact ? "inline-flex min-w-0 max-w-[55%] shrink-0" : "mt-2 block min-w-0"}
    >
      <Badge tone={tone} className="max-w-full">
        <span className={compact ? "truncate" : "whitespace-normal leading-snug [overflow-wrap:anywhere]"}>
          {labels}
        </span>
      </Badge>
    </span>
  );
}
