import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { apiFetch, type Team, userMessage, VerkApiError } from "../lib/api";
import { invalidateAgentWork } from "../lib/agentResults";
import { useToast } from "./Toast";
import { Button, LoadError } from "./UI";

const requirements = {
  requireCommit: "Provider-verified commit and branch",
  requireBranch: "Branch",
  requireResultUrl: "Result URL",
  requireTests: "Passing tests",
  requireTypecheck: "Passing type check",
  requireCI: "Passing CI verified by the connected provider",
  requireDocs: "Documentation checked",
};
type Flags = Record<keyof typeof requirements, boolean>;
type Policy = Flags & { revision: number; reason: string };
type PolicyResponse = { policy: Policy; presets: Record<string, Flags> };

function Settings({ team, policy, presets }: PolicyResponse & { team: Team }) {
  const [draft, setDraft] = useState(policy);
  const [reason, setReason] = useState("");
  const { toast } = useToast();
  const qc = useQueryClient();
  const editable = ["OWNER", "ADMIN"].includes(team.role);
  const keys = Object.keys(requirements) as (keyof Flags)[];
  const preset = Object.keys(presets).find(name => keys.every(key => presets[name][key] === draft[key]));
  const dirty = keys.some((key) => draft[key] !== policy[key]);
  const save = useMutation({
    mutationFn: () =>
      apiFetch<{ policy: Policy }>(`/api/teams/${team.id}/agent/policy`, {
        method: "PUT",
        body: JSON.stringify({
          ...Object.fromEntries(keys.map((key) => [key, draft[key]])),
          revision: policy.revision,
          reason: reason.trim(),
        }),
      }),
    onSuccess: (data) => {
      qc.setQueryData(["agent-policy", team.id], { presets, ...data });
      invalidateAgentWork(qc, team.id);
      toast({ title: "Review requirements updated", tone: "success" });
    },
    onError: () => {
      /* The form displays errors beside the unsaved settings. */
    },
  });
  return (
    <form
      className="mt-3 space-y-3 text-[13px]"
      onSubmit={(event) => {
        event.preventDefault();
        if (editable && dirty && reason.trim() && !save.isPending) save.mutate();
      }}
    >
      <p className="text-[12px] text-muted">
        Apply these checks to code submissions for {team.name}. Non-code work skips code checks. Reviewers must
        explain any exception. Changed requirements always need fresh work.
      </p>
      <label className="flex flex-wrap items-center gap-3 font-medium">
        Review preset
        <select value={preset ?? ""} disabled={!editable || save.isPending}
          className="rounded-md border border-separator bg-field-background px-2 py-1.5"
          onChange={e => setDraft({ ...draft, ...presets[e.target.value] })}>
          <option value="" disabled>Custom</option>
          {["Personal", "Professional", "Strict"].filter(name => presets[name]).map(name =>
            <option key={name} value={name}>{name}</option>)}
        </select>
      </label>
      <p className="text-[12px] text-muted">
        {preset === "Personal" ? "Personal requires test results and trusts local reports."
          : preset === "Professional" ? "Professional requires a matching commit and branch from a connected provider, passing tests and a type check."
          : preset === "Strict" ? "Strict also requires a linked result, passing provider CI and a documentation check."
          : "Choose a preset or customize the checks below."}
      </p>
      {!draft.requireCommit && !draft.requireCI && <p className="text-[12px] text-warning">
        Reviewers can accept code without independent commit verification. Record why you trust local builds before saving.
      </p>}
      <fieldset disabled={!editable || save.isPending} className="grid gap-2 sm:grid-cols-2">
        <legend className="sr-only">Required evidence</legend>
        {keys.map((key) => (
          <label key={key} className="flex items-center gap-2">
            <input
              type="checkbox"
              className="accent-accent"
              checked={draft[key]}
              onChange={(e) => setDraft({ ...draft, [key]: e.target.checked })}
            />
            {requirements[key]}
          </label>
        ))}
      </fieldset>
      {policy.reason && <p className="text-[12px] text-muted">Last update · {policy.reason}</p>}
      {dirty && editable && (
        <>
          <label className="block">
            Reason for changing the policy
            <textarea
              className="mt-1 block w-full rounded-md border border-separator bg-field-background p-2"
              required
              rows={2}
              maxLength={1000}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
          {save.isError && (
            <div role="alert" className="text-danger">
              {save.error instanceof VerkApiError && save.error.status === 409 ? (
                <>
                  Another reviewer changed the policy.{" "}
                  <Button onClick={() => void qc.invalidateQueries({ queryKey: ["agent-policy", team.id] })}>
                    Load current policy
                  </Button>
                </>
              ) : (
                userMessage(save.error)
              )}
            </div>
          )}
          <div className="flex gap-2">
            <Button type="submit" variant="primary" disabled={!reason.trim()} loading={save.isPending}>
              Save requirements
            </Button>
            <Button
              disabled={save.isPending}
              onClick={() => {
                setDraft(policy);
                setReason("");
                save.reset();
              }}
            >
              Discard edits
            </Button>
          </div>
        </>
      )}
    </form>
  );
}

export function ReviewPolicy({ team }: { team: Team }) {
  const query = useQuery({
    queryKey: ["agent-policy", team.id],
    queryFn: () => apiFetch<PolicyResponse>(`/api/teams/${team.id}/agent/policy`),
    refetchOnWindowFocus: false,
  });
  return (
    <details className="rounded-lg border border-separator bg-overlay p-4">
      <summary className="text-[13px] font-semibold">Review requirements</summary>
      {query.isError ? (
        <LoadError query={query} />
      ) : query.data ? (
        <Settings key={query.data.policy.revision} {...query.data} team={team} />
      ) : (
        <p>Loading…</p>
      )}
    </details>
  );
}
