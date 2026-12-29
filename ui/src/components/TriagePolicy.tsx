import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, userMessage, type Team } from "../lib/api";
import { Dialog } from "./Dialog";
import { Button, LoadError } from "./UI";

type Policy = {
  revision: number;
  rotation: string[];
  required: string[];
  holidays: string[];
  slaHours: number | null;
};
type Member = { userId: string; name: string | null; email: string; role: string };
type Data = { policy: Policy; members: Member[]; onCall?: string };
const input = "rounded-md border border-separator bg-field-background px-2 py-1 text-foreground";
const toggle = (values: string[], key: string) =>
  values.includes(key) ? values.filter((v) => v !== key) : [...values, key];

export function TriagePolicy({ team }: { team: Team }) {
  const [open, setOpen] = useState(false);
  const path = "/api/teams/" + team.id + "/triage/policy";
  const query = useQuery({
    queryKey: ["triage-policy", team.id],
    queryFn: () => apiFetch<Data>(path),
    enabled: open,
  });
  const client = useQueryClient();
  const save = useMutation({
    mutationFn: (body: Policy) => apiFetch(path, { method: "PUT", body: JSON.stringify(body) }),
    onSuccess: () => {
      setOpen(false);
      void client.invalidateQueries({ queryKey: ["triage-policy", team.id] });
    },
  });
  return (
    <>
      <Button
        size="xs"
        onClick={() => {
          save.reset();
          setOpen(true);
        }}
      >
        Triage settings
      </Button>
      {open && (
        <Dialog title="Triage settings" onClose={() => setOpen(false)}>
          {query.isError ? (
            <LoadError query={query} />
          ) : (
            query.data && (
              <Editor
                key={query.data.policy.revision}
                data={query.data}
                busy={save.isPending}
                submit={(p) => save.mutate(p)}
              />
            )
          )}
          {save.isError && (
            <p role="alert" className="text-danger">
              {userMessage(save.error)}
            </p>
          )}
        </Dialog>
      )}
    </>
  );
}
function Editor({ data, busy, submit }: { data: Data; busy: boolean; submit: (p: Policy) => void }) {
  const [p, set] = useState(data.policy);
  const [day, setDay] = useState("");
  const label = (id: string) => {
    const m = data.members.find((m) => m.userId === id);
    return m?.name || m?.email || "Unavailable member";
  };
  return (
    <form
      className="max-h-[60vh] space-y-4 overflow-y-auto p-1 text-[13px]"
      onSubmit={(e) => {
        e.preventDefault();
        submit(p);
      }}
    >
      <fieldset>
        <legend className="font-semibold">Daily rotation</legend>
        <p className="my-1 text-muted">
          New unassigned team issues in triage go to the member on duty. Rotation changes at midnight UTC.
          Disabled accounts are skipped.
        </p>
        <p>On duty now · {data.onCall ? label(data.onCall) : "Unassigned"}</p>
        <ol className="my-2 space-y-1">
          {p.rotation.map((id, i) => (
            <li className="flex items-center gap-2" key={id}>
              <span className="min-w-0 flex-1 truncate">
                {i + 1}. {label(id)}
              </span>
              {i > 0 && (
                <Button
                  size="xs"
                  type="button"
                  onClick={() => {
                    const rotation = [...p.rotation];
                    rotation.splice(i, 1);
                    rotation.splice(i - 1, 0, id);
                    set({ ...p, rotation });
                  }}
                >
                  Move up
                </Button>
              )}
              <Button
                type="button"
                size="xs"
                onClick={() => set({ ...p, rotation: toggle(p.rotation, id) })}
              >
                Remove
              </Button>
            </li>
          ))}
        </ol>
        <select
          className={input + " max-w-full"}
          aria-label="Add rotation member"
          value=""
          onChange={(e) => set({ ...p, rotation: [...p.rotation, e.target.value] })}
        >
          <option value="" disabled>
            Add a member
          </option>
          {data.members
            .filter((m) => m.role !== "GUEST" && !p.rotation.includes(m.userId))
            .map((m) => (
              <option value={m.userId} key={m.userId}>
                {label(m.userId)}
              </option>
            ))}
        </select>
      </fieldset>
      <fieldset className="flex flex-wrap gap-3">
        <legend className="mb-2 font-semibold">Required to accept an issue</legend>
        {["priority", "project", "assignee", "estimate", "description", "label", "dueDate"].map((key) => (
          <label key={key} className="flex items-center gap-1">
            <input
              type="checkbox"
              checked={p.required.includes(key)}
              onChange={() => set({ ...p, required: toggle(p.required, key) })}
            />
            {key === "dueDate" ? "due date" : key}
          </label>
        ))}
      </fieldset>
      <label className="block">
        Escalate after{" "}
        <input
          className={input + " w-24"}
          type="number"
          min={1}
          max={8760}
          value={p.slaHours ?? ""}
          placeholder="Off"
          onChange={(e) => set({ ...p, slaHours: e.target.value ? Number(e.target.value) : null })}
        />{" "}
        hours
      </label>
      <p className="text-muted">
        Snoozes and holidays pause the response clock. Overdue reminders go to the on-call member, assignee
        or an administrator with access.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <input
          className={input}
          type="date"
          aria-label="Holiday"
          value={day}
          onChange={(e) => setDay(e.target.value)}
        />
        <Button
          type="button"
          size="xs"
          disabled={!day || p.holidays.includes(day)}
          onClick={() => {
            set({ ...p, holidays: [...p.holidays, day].sort() });
            setDay("");
          }}
        >
          Add holiday
        </Button>
        {p.holidays.map((d) => (
          <Button
            key={d}
            size="xs"
            type="button"
            onClick={() => set({ ...p, holidays: toggle(p.holidays, d) })}
          >
            Remove {d}
          </Button>
        ))}
      </div>
      <Button variant="primary" type="submit" loading={busy}>
        Save triage settings
      </Button>
    </form>
  );
}
