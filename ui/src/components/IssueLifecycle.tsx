import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { apiFetch, type Team, userMessage } from "../lib/api";
import { Button, LoadError } from "./UI";

type Policy = { revision: number; closeDays: number | null; archiveDays: number | null };
type Preview = {
  policy: Policy;
  items: { identifier: string; title: string; action: string }[];
  more: boolean;
};

export function IssueLifecycle({ team }: { team: Team }) {
  const path = "/api/teams/" + encodeURIComponent(team.id) + "/issue-lifecycle";
  const client = useQueryClient();
  const [draft, setDraft] = useState<Policy>();
  const key = ["issue-lifecycle", team.id];
  const query = useQuery({ queryKey: key, queryFn: () => apiFetch<Preview>(path) });
  const command = useMutation({
    mutationFn: ({ policy, save }: { policy: Policy; save: boolean }) =>
      apiFetch<Preview>(path, { method: save ? "PUT" : "POST", body: JSON.stringify(policy) }),
    onSuccess: (preview, { save }) => {
      if (save) {
        client.setQueryData(key, preview);
        setDraft(undefined);
      }
    },
  });
  if (query.isError) return <LoadError query={query} />;
  const p = draft ?? query.data?.policy;
  if (!p) return null;
  const preview = draft ? command.data : query.data;
  const busy = command.isPending;
  return (
    <section className="space-y-3 rounded-lg border border-separator bg-background p-5 text-[13px] text-foreground">
      <h2 className="text-[14px] font-semibold">Daily issue cleanup</h2>
      <p className="text-muted">
        Only team-visible issues qualify. Recent comments, open subissues, triage, future reminders and
        active repeats prevent cleanup. Leave a field empty to turn that rule off.
      </p>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          command.mutate({ policy: p, save: false });
        }}
      >
        {(["closeDays", "archiveDays"] as const).map((field) => (
          <label key={field} className="flex flex-wrap items-center gap-2">
            {field === "closeDays"
              ? "Cancel inactive backlog and to-do issues after"
              : "Archive completed or canceled issues after"}
            <input
              type="number"
              placeholder="Off"
              min={1}
              max={3650}
              value={p[field] ?? ""}
              disabled={busy}
              className="w-24 rounded-md border border-separator bg-field-background px-2 py-1"
              onChange={(e) => {
                command.reset();
                setDraft({ ...p, [field]: e.target.value ? Number(e.target.value) : null });
              }}
            />{" "}
            days
          </label>
        ))}
        <div className="flex flex-wrap items-center gap-2">
          {draft && (
            <Button size="sm" disabled={busy} type="submit">
              Preview changes
            </Button>
          )}
          {draft && preview && (
            <Button
              type="button"
              variant="primary"
              size="sm"
              loading={busy}
              onClick={() => command.mutate({ policy: p, save: true })}
            >
              Save daily rules
            </Button>
          )}
          {draft && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => {
                command.reset();
                setDraft(undefined);
              }}
            >
              Discard
            </Button>
          )}
        </div>
      </form>
      {command.isError && (
        <p className="text-danger" role="alert">
          {userMessage(command.error)}
        </p>
      )}
      {command.isSuccess && !draft && (
        <p role="status" className="text-success">
          Daily rules saved
        </p>
      )}
      {preview && (
        <div aria-live="polite">
          <p className="text-muted">
            {preview.items.length}
            {preview.more ? "+" : ""} eligible now. The daily job checks eligibility again. Archiving
            revokes linked customer progress pages.
          </p>
          <ul className="max-h-48 overflow-auto">
            {preview.items.map((i) => (
              <li className="mt-1 flex gap-2" key={i.identifier}>
                <span className="font-medium">{i.action}</span>
                <span className="shrink-0 text-muted">{i.identifier}</span>
                <span className="truncate">{i.title}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
