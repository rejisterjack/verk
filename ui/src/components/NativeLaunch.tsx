import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, invokeTauri, type Team, type Issue } from "../lib/api";
import { invalidateAgentWork } from "../lib/agentResults";
import { Button, CopyButton } from "./UI";

type Repo = { id: string; root: string; name: string; head: string; brief: string };
import { ModelField, RunInspector, type Run } from "./RunInspector";
const canRun = (team?: Team) =>
  "__TAURI_INTERNALS__" in window && (!team || ["OWNER", "ADMIN"].includes(team.role));
const recoverable = (run: Run) =>
  !!run.path &&
  !run.trace?.reviewing &&
  ["Stopped", "Failed", "Interrupted", "Local review", "In review"].includes(run.status);
const field =
  "min-w-0 max-w-full rounded-md border border-separator bg-background p-1.5 text-[12px] text-foreground";
const problem = (e: unknown) => (e instanceof Error ? e.message : String(e));
async function native<T>(command: string, team: Team | undefined, args: Record<string, unknown> = {}) {
  const data = await invokeTauri<T>(command, { teamId: team?.id, ...args });
  if (data == null) throw Error("Desktop action unavailable.");
  return data;
}
function useRepos(team: Team) {
  return useQuery({
    queryKey: ["local-repos", team.id],
    queryFn: () => native<{ repos: Repo[]; codex: boolean }>("repository_list", team),
    enabled: canRun(team),
    retry: false,
    staleTime: 30000,
  });
}
export function RepositoryPanel({ team }: { team: Team }) {
  const qc = useQueryClient();
  const repos = useRepos(team);
  const [client, setClient] = useState("codex");
  const [draft, setDraft] = useState({ name: "", body: "" });
  const action = useMutation({
    mutationFn: async ({ op, id }: { op: string; id?: string }) => {
      if (op === "memory") {
        await apiFetch("/api/teams/" + team.id + "/documents", {
          method: "POST",
          body: JSON.stringify({ title: draft.name + " · Repository guide", body: draft.body }),
        });
        setDraft({ name: "", body: "" });
        await qc.invalidateQueries({ queryKey: ["documents", team.id] });
        return "Product memory saved in Docs.";
      }
      const result = await native<string>(op, team, { repoId: id, client });
      await repos.refetch();
      return result;
    },
  });
  if (!canRun(team)) return null;
  return (
    <section className="space-y-3 rounded-xl border border-separator bg-surface p-5 text-[13px]">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-[15px] font-semibold">Repositories on this device</h2>
        <Button disabled={action.isPending} onClick={() => void repos.refetch()}>
          Refresh
        </Button>
        <Button
          variant="primary"
          loading={action.isPending}
          onClick={() => action.mutate({ op: "repository_select" })}
        >
          Choose Git repository
        </Button>
      </div>
      <p className="text-muted">
        Select a trusted checkout for {team.name}. Review detected tools before saving a guide. Install OAuth
        settings in this repository to connect your editor.
      </p>
      {repos.data && (
        <p>
          {repos.data.codex
            ? "Codex CLI detected. Sign in locally before starting a run from an issue."
            : "Install and sign in to Codex CLI to run tasks directly. Editor setup works independently."}
        </p>
      )}
      {repos.data?.repos.map((r) => (
        <div key={r.id} className="flex flex-wrap items-center gap-2 border-t border-separator pt-3">
          <div className="mr-auto">
            <strong>{r.name}</strong> {r.head.slice(0, 10) || "Checkout unavailable"}
            <p className="break-all text-muted">{r.root}</p>
          </div>
          <Button
            disabled={!r.head || !!draft.name}
            onClick={() => {
              action.reset();
              setDraft({ name: r.name, body: r.brief });
            }}
          >
            Review guide
          </Button>
          <select
            aria-label={"Editor for " + r.name}
            className={field}
            value={client}
            onChange={(e) => setClient(e.target.value)}
          >
            {["codex", "cursor", "claude-code", "vscode"].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
          <Button
            disabled={!r.head || action.isPending}
            onClick={() => action.mutate({ op: "repository_bind", id: r.id })}
          >
            Install here
          </Button>
          <Button
            disabled={action.isPending}
            onClick={() => {
              if (
                window.confirm(
                  "Forget this path? Git files, worktrees and installed editor settings will remain.",
                )
              )
                action.mutate({ op: "repository_select", id: r.id });
            }}
          >
            Forget
          </Button>
        </div>
      ))}
      {draft.name && (
        <div className="space-y-2">
          <p>
            Review the proposed commands and add conventions. Saving shares this document with {team.name} and
            its agents.
          </p>
          <textarea
            aria-label="Repository guide"
            className={field + " w-full font-mono"}
            rows={11}
            value={draft.body}
            onChange={(e) => setDraft({ ...draft, body: e.target.value })}
          />
          <div className="flex gap-2">
            <Button
              variant="primary"
              loading={action.isPending}
              disabled={!draft.body.trim()}
              onClick={() => action.mutate({ op: "memory" })}
            >
              Save to product memory
            </Button>
            <Button disabled={action.isPending} onClick={() => setDraft({ name: "", body: "" })}>
              Discard
            </Button>
          </div>
        </div>
      )}
      {action.data && <p role="status">{action.data}</p>}
      {(action.error || repos.error) && (
        <p role="alert" className="text-danger">
          {problem(action.error || repos.error)}
        </p>
      )}
    </section>
  );
}

function useRuns(team?: Team) {
  return useQuery({
    queryKey: ["native-runs", team?.id ?? "device"],
    queryFn: () => native<Run[]>("native_runs", team),
    enabled: canRun(team),
    retry: false,
    refetchInterval: (q) =>
      q.state.data?.some(
        (r) => r.trace?.reviewing || ["Running", "Inspect changes", "Submitting"].includes(r.status),
      )
        ? 2500
        : 15000,
  });
}
export function NativeRuns({
  team,
  issue,
  deviceId,
  onResume,
}: {
  team?: Team;
  issue?: Issue;
  deviceId?: string;
  onResume?: (id: string) => void;
}) {
  const qc = useQueryClient();
  const runs = useRuns(team);
  const [expanded, setExpanded] = useState(false);
  const states = runs.data?.map((r) => r.id + r.status).join(",");
  useEffect(() => {
    if (states && team) invalidateAgentWork(qc, team.id);
  }, [states, qc, team?.id]);
  const [links, setLinks] = useState<Record<string, string>>({});
  const send = useMutation({
    mutationFn: (runId: string) =>
      native<boolean>("submit_native_run", team, { runId, resultUrl: links[runId] ?? "" }),
    onSuccess: () => void runs.refetch(),
  });
  const cancel = useMutation({
    mutationFn: (runId: string) => native<boolean>("cancel_native_run", team, { runId }),
    onSuccess: () => void runs.refetch(),
  });
  if (!canRun(team)) return null;
  const visible = runs.data?.filter((r) => (deviceId ? r.issue === deviceId : !issue || r.issue === issue.id));
  if (!visible?.length && !runs.error)
    return !team && !deviceId ? (
      <p role="status">{runs.isPending ? "Loading history…" : "No local runs yet."}</p>
    ) : null;
  return (
    <section className="space-y-2 text-[12px]">
      {!issue && <h2 className="font-semibold">Local Codex runs · this device</h2>}
      {(runs.error || cancel.error || send.error) && (
        <p role="alert" className="text-danger">
          {problem(runs.error || cancel.error || send.error)}
        </p>
      )}
      {visible?.slice(0, expanded ? undefined : 5).map((run) => (
        <div key={run.id} className="space-y-1 rounded-lg border border-separator bg-surface p-3">
          <div className="flex flex-wrap items-center gap-2">
            {run.trace?.label && <span className="break-all">{run.trace.label}</span>}
            <strong>{run.status}</strong>
            <code className="mr-auto break-all">{run.branch}</code>
            {(run.trace?.reviewing || ["Running", "Inspect changes"].includes(run.status)) && (
              <Button size="sm" loading={cancel.isPending} onClick={() => cancel.mutate(run.id)}>
                {run.trace?.reviewing ? "Stop review" : "Stop run"}
              </Button>
            )}
            {run.path && <CopyButton size="sm" value={run.path} label="Copy worktree path" />}
          </div>
          <p>{run.detail}</p>
          {team && run.report && run.status === "Inspect changes" && (
            <>
              <pre className="max-h-52 overflow-y-auto whitespace-pre-wrap break-words rounded-md bg-background p-2">
                {run.report}
              </pre>
              <div className="flex flex-wrap gap-2">
                <input
                  type="url"
                  className={field + " flex-1"}
                  aria-label="Pull request URL"
                  placeholder="Pull request link (optional)"
                  value={links[run.id] ?? ""}
                  onChange={(e) => setLinks({ ...links, [run.id]: e.target.value })}
                />
                <Button
                  size="sm"
                  disabled={run.trace?.reviewing}
                  loading={send.isPending}
                  onClick={() => {
                    if (
                      window.confirm(
                        "Share this report with " +
                          team.name +
                          " for review? Confirm that the reported checks still describe your changes.",
                      )
                    )
                      send.mutate(run.id);
                  }}
                >
                  Send to review
                </Button>
              </div>
            </>
          )}
          {!!run.overlaps.length && (
            <p role="alert" className="break-all text-warning">
              Also changed in another worktree · {run.overlaps.join(", ")}
            </p>
          )}
          {run.trace && (
            <RunInspector
              key={run.trace.startedAt}
              run={run}
              teamId={team?.id}
              refresh={() => void runs.refetch()}
            />
          )}
          {onResume && recoverable(run) && (
            <Button size="sm" onClick={() => onResume(run.id)}>
              Resume worktree
            </Button>
          )}
        </div>
      ))}
      {visible && visible.length > 5 && (
        <Button size="sm" onClick={() => setExpanded(!expanded)}>
          {expanded ? "Show latest" : "All " + visible.length + " runs"}
        </Button>
      )}
    </section>
  );
}

export function NativeLaunch({
  team,
  issue,
  onStart,
  contextHash,
  tokenBudget,
  contentHash,
}: {
  tokenBudget: number;
  contentHash?: string;
  contextHash: string;
  team: Team;
  issue: Issue;
  onStart: () => void;
}) {
  const repos = useRepos(team);
  const qc = useQueryClient();
  const [selected, setSelected] = useState("");
  const [model, setModel] = useState("");
  const [resume, setResume] = useState("");
  const previous = useRuns(team).data?.filter((r) => r.issue === issue.id && recoverable(r)) ?? [];
  const options = repos.data?.repos.filter((r) => r.head) ?? [];
  const repo = options.find((r) => r.id === selected) ?? options[0];
  const run = useMutation({
    mutationFn: () =>
      native<string>("start_native_run", team, {
        repoId: repo?.id,
        issueId: issue.id,
        revision: issue.revision,
        contextHash,
        tokenBudget,
        contentHash,
        model,
        resumeId: resume || undefined,
      }),
    onSuccess: () => {
      onStart();
      invalidateAgentWork(qc, team.id);
      void qc.invalidateQueries({ queryKey: ["native-runs", team.id] });
    },
  });
  if (!canRun(team)) return null;
  return (
    <div className="space-y-2 text-[12px]">
      <details>
        <summary className="cursor-pointer font-medium">Run with local Codex</summary>
        {repo && repos.data?.codex ? (
          <>
            <p className="my-2 text-muted">
              Start from committed HEAD or continue in a retained worktree with a fresh claim. Your signed-in
              Codex CLI receives the task brief and can read repository files, edit and run checks. Provider
              usage may incur charges. Inspect the worktree and report before sharing.
            </p>
            <div className="flex flex-wrap gap-2">
              <select
                aria-label="Run repository"
                className={field}
                value={repo.id}
                onChange={(e) => setSelected(e.target.value)}
              >
                {options.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.root}
                  </option>
                ))}
              </select>
              {!!previous.length && (
                <select
                  aria-label="Worktree"
                  className={field}
                  value={resume}
                  onChange={(e) => setResume(e.target.value)}
                >
                  <option value="">New worktree</option>
                  {previous.map((r) => (
                    <option key={r.id} value={r.id}>
                      Resume {r.branch} · {r.status}
                    </option>
                  ))}
                </select>
              )}
              <ModelField value={model} change={setModel} />
              <Button
                size="sm"
                disabled={!!resume && !previous.some((r) => r.id === resume)}
                loading={run.isPending}
                onClick={() => run.mutate()}
              >
                {resume ? "Review and resume" : "Review and start"}
              </Button>
            </div>
          </>
        ) : (
          <p className="mt-1 text-muted">
            Choose a trusted repository in MCP & AI Agents Hub and sign in to the Codex CLI.
          </p>
        )}
        {(run.error || repos.error) && (
          <p role="alert" className="text-danger">
            {problem(run.error || repos.error)}
          </p>
        )}
      </details>
    </div>
  );
}
