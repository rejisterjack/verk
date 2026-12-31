import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, type Issue, type Team, userMessage } from "../lib/api";
import { agentResultsQuery, type AgentClaim, invalidateAgentWork } from "../lib/agentResults";
import { AgentResultCard } from "./AgentWork";
import { ProductMemory } from "./ProductMemory";
import { NativeLaunch, NativeRuns } from "./NativeLaunch";
import { Dialog } from "./Dialog";
import { IconAgents } from "./Icons";
import { Badge, Button, CopyButton, LoadError } from "./UI";

import { type Brief, type ContextState, type Intent, defaultIntent, handoffGuard, taskPrompt } from "../lib/handoff";

export function DecisionControl({
  teamId, comment, issueId,
}: {
  teamId: string;
  comment: { id: string; isDecision: boolean; updatedAt: string };
  issueId: string;
}) {
  const qc = useQueryClient();
  const pin = useMutation({
    mutationFn: () => apiFetch(`/api/teams/${teamId}/comments/${comment.id}`, {
      method: "PATCH",
      body: JSON.stringify({ isDecision: !comment.isDecision, updatedAt: comment.updatedAt }),
    }),
    onSettled: async () => {
      invalidateAgentWork(qc, teamId);
      await qc.invalidateQueries({ queryKey: ["comments", teamId, issueId] });
    },
  });
  return (
    <Button size="xs" variant="ghost" loading={pin.isPending} aria-pressed={comment.isDecision}
      onClick={() => pin.mutate()} title="Keep important decisions in future agent briefs">
      {comment.isDecision ? "Unpin decision" : "Pin decision"}
    </Button>
  );
}

function Coverage({ brief }: { brief: Brief }) {
  const coverage = brief.manifest.coverage;
  if (!coverage) return <p className="text-warning">Source coverage could not be verified.</p>;
  return (
    <details className="space-y-2 rounded-lg border border-separator bg-surface p-3 text-[12px]">
      <summary className="font-medium">
        Source coverage · {coverage.included}/{coverage.considered} complete · {coverage.partial} shortened · {coverage.omitted} omitted
      </summary>
      <p>{coverage.required} required · {coverage.requiredMissing} missing</p>
      <ul className="space-y-1">
        {Object.entries(coverage.byType).map(([name, count]) => (
          <li key={name}>
            {name} · {count.included} complete · {count.partial} shortened · {count.omitted} omitted
          </li>
        ))}
      </ul>
      {brief.manifest.items.filter(item => item.elisionReason).map((item, i) =>
        <p className="text-warning" key={i}>{item.reason} · {item.elisionReason}</p>)}
      {[...coverage.gaps, ...coverage.queryLimits].map((entry, index) => (
        <p className="text-muted" key={index}>{entry}</p>
      ))}
    </details>
  );
}

export function IssueHandoff({ team, issue, dirty, decisions }: {
  team: Team;
  issue: Issue;
  dirty: boolean;
  decisions: number;
}) {
  const [open, setOpen] = useState(false);
  const [memory, setMemory] = useState(false);
  const [agent, setAgent] = useState("Codex");
  const [include, setInclude] = useState(false);
  const results = useQuery(agentResultsQuery(team.id, issue.id));
  const claims = useQuery({
    queryKey: ["agent-claims", team.id],
    queryFn: () => apiFetch<{ claims: AgentClaim[] }>(`/api/teams/${team.id}/agent/claims`),
    refetchInterval: 30_000,
  });
  const context = useQuery({
    queryKey: ["agent-context-state", team.id, issue.id, issue.revision],
    queryFn: () => apiFetch<ContextState>(`/api/teams/${team.id}/agent/context-state/${issue.id}`),
    refetchInterval: open ? 10_000 : 30_000,
    retry: false,
    staleTime: 0,
  });
  const current = claims.data?.claims.find((c) => c.issueId === issue.id);
  const [latest, ...older] = results.data?.results ?? [];
  const blocked = !!context.data?.blocked;
  const loading = context.isPending || claims.isPending || results.isPending;
  const readOnly = Boolean(dirty || loading || blocked || context.isError || results.isError || claims.isError || current || latest?.status === "pending" || issue.archivedAt ||
    ["DONE", "CANCELED", "CANCELLED"].includes(issue.status));
  const [budget,setBudget] = useState(8000);
  const generate = useMutation({
    mutationFn: (tokenBudget:number) => apiFetch<Brief>(`/api/teams/${team.id}/agent/context`, {
      method: "POST",
      body: JSON.stringify({ kind: "issue", targetId: issue.id, tokenBudget }),
    }),
  });
  const brief = generate.data;
  const guard = brief && handoffGuard(brief, context.data, issue);
  const research = blocked || guard === "blocked";
  const reviewOnly = readOnly || guard !== "ready";
  const [choice, setChoice] = useState<Intent | null>(null);
  const intent = choice ?? defaultIntent(issue.title);
  const mode = research ? "research" : intent !== "implement" ? intent : reviewOnly ? "review" : latest ? "resume" : "implement";
  const prompt = brief ? taskPrompt(team, issue, agent, brief, mode) : "";
  const text = include && brief ? `${prompt}\n\n---\nProject reference material\n\n${brief.markdown}` : prompt;
  return (
    <section aria-label="Agent handoff" className="mt-3 space-y-2 text-[12px]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5 font-medium">
          <IconAgents size={14} />
          <Button size="xs" variant="ghost" onClick={event => {
            // WebKit can leave focus on the document when a button is clicked.
            event.currentTarget.focus({ preventScroll: true });
            setMemory(true);
          }}>Session &amp; decisions</Button>
          {decisions > 0 && <Badge tone="accent">{decisions} pinned</Badge>}
        </div>
        <Button size="xs" disabled={loading} onClick={() => { setInclude(false); setChoice(null); setOpen(true); generate.mutate(budget); }}>
          {blocked ? "Research blockers" : readOnly ? "Prepare review" : latest ? "Resume with agent" : "Send to agent"}
        </Button>
      </div>
      <NativeRuns team={team} issue={issue} />
      {current && <p className="break-words text-muted">{current.agentName} is working{current.note && " · " + current.note}</p>}
      {memory && <ProductMemory team={team} issue={issue} onClose={() => setMemory(false)} />}
      {blocked && <p className="text-warning">Resolve the open dependencies to start implementation. A research brief is available now.</p>}
      {context.isError && <LoadError query={context} />}
      {claims.isError && <LoadError query={claims} />}
      {results.isError && <LoadError query={results} />}
      {latest && <AgentResultCard team={team} result={latest} showIssue={false} />}
      {older.length > 0 && (
        <details className="space-y-2">
          <summary className="cursor-pointer font-medium text-accent">Earlier submissions ({older.length})</summary>
          {older.map(result => <AgentResultCard key={result.id} team={team} result={result} showIssue={false} />)}
        </details>
      )}
      {open && (
        <Dialog title={`${issue.identifier} · ${research ? "Research blockers" : readOnly ? "Review" : "Agent handoff"}`} onClose={() => setOpen(false)}>
          <div className="space-y-3 text-[13px]">
            {research && <p className="rounded-md bg-warning-soft p-2 text-warning-soft-foreground">
              Research only. There are unresolved dependencies on this issue.
            </p>}
            {guard === "changed" && <p role="alert" className="text-warning">
              This issue changed. Reopen the latest saved issue before preparing a handoff.
            </p>}
            {guard === "incomplete" && <p role="alert" className="text-warning">
              A required source is missing. Review the coverage gaps before starting work.
            </p>}
            <label className="flex items-center justify-between">Task mode
              <select aria-label="Task mode" className="rounded-md border border-separator bg-field-background p-1"
                disabled={research || !brief} value={mode === "resume" ? "implement" : mode}
                onChange={e => setChoice(e.target.value as Intent)}>
                <option value="verify">Verify</option>
                <option value="review">Review</option>
                <option value="research">Research</option>
                <option value="implement" disabled={reviewOnly}>{latest ? "Resume implementation" : "Implement"}</option>
              </select>
            </label>
            <p className="text-xs text-muted">Attachments are excluded from the brief and coverage count. Share any required checklist separately.</p>
            {brief && !reviewOnly && (mode === "implement" || mode === "resume") && <NativeLaunch team={team} issue={issue} contentHash={brief.contentHash} tokenBudget={brief.tokenBudget ?? budget} contextHash={brief.contextHash} onStart={()=>setOpen(false)} />}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="handoff-agent" className="font-medium">Coding agent</label>
              <select id="handoff-agent" value={agent} onChange={e => setAgent(e.target.value)}
                className="rounded-md border border-separator bg-field-background px-2 py-1.5">
                {["Codex", "Claude Code", "Cursor", "Windsurf", "VS Code", "Other"].map(a => <option key={a}>{a}</option>)}
              </select>
            </div>
            <p className="text-muted">
              Paste the prompt into {agent === "Other" ? "your agent" : agent} with the repository open.
              {" "}<Link className="text-accent underline" to={`/t/${team.slug}/mcp`}>Connect Verk MCP</Link> first.
              {" "}Copying does not start a job or reserve the issue.
            </p>
            {dirty && <p role="status" className="rounded-md bg-warning-soft p-2 text-warning-soft-foreground">
              This brief uses saved work. Save your edits and reopen the handoff to include them.
            </p>}
            <label className="flex flex-wrap items-center gap-2">
              Brief budget
              <select value={budget} disabled={generate.isPending}
                className="rounded-md border border-separator bg-field-background px-2 py-1.5"
                onChange={e => {
                  const next=Number(e.target.value);
                  setBudget(next);
                  generate.mutate(next);
                }}>
                {[2000,8000,16000,32000,64000,128000].map(n=><option value={n} key={n}>{n.toLocaleString()} tokens</option>)}
              </select>
              <span className="text-[12px] text-muted">Larger briefs may increase provider costs.</span>
            </label>
            {generate.isPending && <p role="status">Gathering saved context…</p>}
            {generate.isError && (
              <div role="alert" className="text-danger">
                {userMessage(generate.error)} <Button onClick={() => generate.mutate(budget)}>Retry</Button>
              </div>
            )}
            {brief && (
              <>
                <Coverage brief={brief} />
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={include} onChange={e => setInclude(e.target.checked)} />
                  Include the saved brief (about {brief.tokenEstimate.toLocaleString()} tokens)
                </label>
                <p className="text-[12px] text-muted">
                  {include ? "Review the text below before sharing it with your provider." : "Your agent will request the latest brief from Verk using its own access."}
                  {" "}Use the <Link className="text-accent underline" to={`/t/${team.slug}/docs?template=memory`}>Product memory template</Link> for shared conventions.
                </p>
                {brief.manifest.items.some(i => i.elided) && (
                  <p className="text-warning">Some sources were shortened. Read the originals before relying on this brief.</p>
                )}
              </>
            )}
            {brief && guard !== "changed" && <textarea readOnly rows={9} value={text} aria-label="Agent prompt"
              className="w-full resize-y rounded-lg border border-separator bg-surface p-3 font-mono text-[12px] leading-relaxed" />}
            <div className="flex items-center justify-end gap-2">
              <Button variant="ghost" onClick={() => setOpen(false)}>Close</Button>
              {guard === "changed" && <Button onClick={() => { void context.refetch(); generate.mutate(budget); }}>Refresh brief</Button>}
              {brief && guard !== "changed" && <CopyButton size="sm" className="border border-separator" label="Copy prompt" value={text} />}
            </div>
          </div>
        </Dialog>
      )}
    </section>
  );
}
