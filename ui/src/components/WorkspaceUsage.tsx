import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { apiFetch, userMessage } from "../lib/api";
import { Button, LoadError } from "./UI";

const fields = [
  ["maxMembers", "members", "Members", 1],
  ["maxTeams", "teams", "Teams", 1],
  ["maxIssues", "issues", "Issues", 1],
  ["maxStorageBytes", "storageBytes", "Attachment bytes", 0],
] as const;
type Field = (typeof fields)[number];
type Limits = Record<Field[0], number | null> & { enforcementEnabled: boolean };
type Usage = Limits & {
  used: Record<Field[1], number>;
  periods: { period: string; metric: Field[1]; added: number }[];
  history: { at: number; actor: string | null; limits: Limits }[];
};

function describe(limits: Limits) {
  return (limits.enforcementEnabled ? "Enforced" : "Disabled") + " · " +
    fields.map(([key, , label]) => label + " " + (limits[key]?.toLocaleString() ?? "unlimited")).join(", ");
}

export function WorkspaceUsage({ workspaceId, userId }: { workspaceId: string; userId: string }) {
  const queryKey = ["workspace-usage", workspaceId, userId];
  const endpoint = "/api/workspaces/" + encodeURIComponent(workspaceId) + "/usage";
  const cache = useQueryClient();
  const [preview, setPreview] = useState<Limits>();
  const query = useQuery({ queryKey, queryFn: () => apiFetch<Usage>(endpoint), retry: false });
  const save = useMutation({
    mutationFn: (body: Limits) => apiFetch<Usage>(endpoint, { method: "PUT", body: JSON.stringify(body) }),
    onSuccess: (updated) => {
      cache.setQueryData(queryKey, updated);
      setPreview(undefined);
    },
  });
  if (query.isError) return <LoadError query={query} />;
  const usage = query.data;
  if (!usage) return <p role="status">Loading workspace usage…</p>;
  return (
    <section className="space-y-3 rounded-lg border border-separator bg-background p-5 text-[13px]">
      <h2 className="text-[14px] font-semibold">Workspace usage</h2>
      <p className="text-muted">Leave a limit blank for unlimited use. Limits apply to new additions across all teams.</p>
      <form
        onChange={() => { setPreview(undefined); save.reset(); }}
        onSubmit={(event) => {
          event.preventDefault();
          if (save.isPending) return;
          const data = new FormData(event.currentTarget);
          const limits = Object.fromEntries(fields.map(([key]) => {
            const raw = data.get(key);
            return [key, raw === "" ? null : Number(raw)];
          })) as Record<Field[0], number | null>;
          setPreview({ ...limits, enforcementEnabled: data.has("enforce") });
        }}
      >
        <fieldset className="space-y-3" disabled={save.isPending}>
          <div className="grid gap-3 sm:grid-cols-2">
            {fields.map(([key, metric, label, min]) => (
              <label key={key} className="grid gap-1">
                <span>{label} <span className="text-muted">({usage.used[metric].toLocaleString()} used)</span></span>
                <input
                  aria-label={label + " limit"} name={key} type="number" min={min} step={1}
                  max={Number.MAX_SAFE_INTEGER} placeholder="Unlimited" defaultValue={usage[key] ?? ""}
                  className="h-8 min-w-0 rounded-md border border-separator bg-field-background px-2"
                />
              </label>
            ))}
          </div>
          <label className="flex items-center gap-2">
            <input name="enforce" type="checkbox" defaultChecked={usage.enforcementEnabled} />
            Enforce workspace limits
          </label>
          {preview ? (
            <div className="space-y-2 rounded-lg border border-separator p-3">
              <p role="status">{describe(preview)}</p>
              {preview.enforcementEnabled && fields.map(([key, metric, label]) => {
                const cap = preview[key];
                return cap !== null && cap <= usage.used[metric]
                  ? <p className="text-warning" key={key}>{label} will have no remaining capacity. Existing data will be kept.</p>
                  : null;
              })}
              <div className="flex flex-wrap gap-2">
                <Button type="button" onClick={() => save.mutate(preview)}>
                  {save.isPending ? "Saving…" : "Confirm limits"}
                </Button>
                <Button type="button" variant="secondary" onClick={() => setPreview(undefined)}>Cancel</Button>
              </div>
            </div>
          ) : <Button type="submit">Review limits</Button>}
          {save.isSuccess && <p role="status">Workspace limits saved.</p>}
          {save.isError && <p role="alert" className="text-danger">{userMessage(save.error, "Could not save limits.")}</p>}
        </fieldset>
      </form>
      <details>
        <summary className="cursor-pointer">Monthly additions and recent changes</summary>
        <p className="mt-2 text-muted">Additions since limits were first saved, up to 12 months. Removing an item frees capacity.</p>
        {!usage.periods.length && <p>No additions recorded.</p>}
        <ul>
          {usage.periods.map(({ period, metric, added }) => (
            <li key={period + metric}>{period} · {fields.find(([, id]) => id === metric)?.[2]} · {added.toLocaleString()}</li>
          ))}
        </ul>
        <h3 className="mt-3 font-medium">Recent policy changes</h3>
        {!usage.history.length && <p>No changes recorded.</p>}
        <ol>
          {usage.history.map(({ at, actor, limits }, index) => (
            <li key={index} className="border-t border-separator py-2">
              {new Date(at).toLocaleString()} · {actor ?? "Administrator"} · {describe(limits)}
            </li>
          ))}
        </ol>
      </details>
    </section>
  );
}
