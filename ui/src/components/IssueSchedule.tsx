import {locale as regionalLocale} from "../lib/localization";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "../lib/api";
import { useReportError } from "./Toast";
import { Button, LoadError } from "./UI";

type Reminder = { id: string; revision: number; note: string; remindAt: string };
type Schedule = {
  reminders: Reminder[];
  canRepeat: boolean;
  repeat: null | {
    id: string;
    revision: number;
    frequency: string;
    every: number;
    timeZone: string;
    nextAt: string;
    paused: boolean;
    canManage: boolean;
  };
};
const input =
  "mt-1 block min-w-0 w-full rounded-md border border-separator bg-field-background px-2 py-1.5 text-[12px] text-foreground focus:border-accent";
function localDate(iso: string) {
  const date = new Date(iso);
  return new Date(date.valueOf() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
export function IssueSchedule({ teamId, issueId }: { teamId: string; issueId: string }) {
  const path = `/api/teams/${teamId}/issues/${issueId}/schedule`;
  const client = useQueryClient();
  const report = useReportError();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Reminder | null>(null);
  const [at, setAt] = useState("");
  const [note, setNote] = useState("");
  const [frequency, setFrequency] = useState("");
  const [interval, setInterval] = useState(1);
  const [end, setEnd] = useState("");
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const query = useQuery({
    queryKey: ["issue-schedule", path],
    queryFn: () => apiFetch<Schedule>(path),
    enabled: open,
  });
  function reset() {
    setEditing(null);
    setNote("");
    setFrequency("");
    setAt("");
    setEnd("");
    setInterval(1);
  }
  const mutate = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      apiFetch<Schedule>(path, { method: "POST", body: JSON.stringify(body) }),
    onSuccess: (value) => {
      client.setQueryData(["issue-schedule", path], value);
      reset();
    },
    onError: (error) => {
      report(error);
      void query.refetch();
    },
  });
  const repeat = query.data?.repeat;
  return (
    <details
      className="mt-4 rounded-lg border border-separator bg-overlay px-3 py-2 text-[12px]"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary className="cursor-pointer font-medium">Reminders and repeats</summary>
      {query.isError && <LoadError query={query} />}
      {query.data && (
        <div className="mt-3 space-y-3">
          {query.data.reminders.map((item) => (
            <div key={item.id} className="space-y-1 border-b border-separator pb-2">
              <p className="break-words font-medium">{item.note || "Private reminder"}</p>
              <p className="text-muted">{new Date(item.remindAt).toLocaleString(regionalLocale)}</p>
              <div className="flex flex-wrap gap-1.5">
                <Button
                  disabled={mutate.isPending}
                  size="sm"
                  onClick={() => {
                    setEditing(item);
                    setAt(localDate(item.remindAt));
                    setFrequency("");
                  }}
                >
                  Reschedule
                </Button>
                <Button
                  disabled={mutate.isPending}
                  size="sm"
                  variant="ghost"
                  onClick={() => mutate.mutate({ action: "cancel", id: item.id })}
                >
                  Cancel reminder
                </Button>
              </div>
            </div>
          ))}
          {repeat && (
            <div className="space-y-1.5 border-b border-separator pb-2">
              <p className="font-medium">
                {repeat.frequency.toLowerCase()} · interval {repeat.every} · {repeat.timeZone}
              </p>
              <p className="text-muted">
                {repeat.paused
                  ? "Paused"
                  : "Next issue on " + new Date(repeat.nextAt).toLocaleString(regionalLocale)}
              </p>
              {repeat.canManage && (
                <div className="flex gap-1.5">
                  <Button
                    size="sm"
                    disabled={mutate.isPending}
                    onClick={() =>
                      mutate.mutate({
                        action: repeat.paused ? "resume" : "pause",
                        id: repeat.id,
                        revision: repeat.revision,
                      })
                    }
                  >
                    {repeat.paused ? "Resume series" : "Pause series"}
                  </Button>
                  <Button
                    size="sm"
                    disabled={mutate.isPending}
                    variant="ghost"
                    onClick={() => {
                      if (window.confirm("Stop creating new issues in this series?"))
                        mutate.mutate({ action: "stop", id: repeat.id, revision: repeat.revision });
                    }}
                  >
                    Stop series
                  </Button>
                </div>
              )}
            </div>
          )}
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const start = new Date(at).toISOString();
              if (editing)
                mutate.mutate({
                  action: "reschedule",
                  id: editing.id,
                  revision: editing.revision,
                  at: start,
                });
              else if (frequency)
                mutate.mutate({
                  action: "repeat",
                  at: start,
                  frequency,
                  every: interval,
                  timeZone: tz,
                  endsAt: end ? new Date(end).toISOString() : null,
                });
              else mutate.mutate({ action: "remind", at: start, note });
            }}
          >
            <fieldset disabled={mutate.isPending} className="space-y-2">
              {!editing && query.data.canRepeat && !repeat && (
                <label className="block">
                  Schedule type
                  <select
                    className={input}
                    value={frequency}
                    onChange={(e) => setFrequency(e.target.value)}
                  >
                    <option value="">Private reminder</option>
                    {["Daily", "Weekly", "Monthly", "Yearly"].map((value) => (
                      <option key={value} value={value.toUpperCase()}>
                        Repeat issue · {value}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label className="block">
                {frequency ? "First occurrence" : "Remind me at"}
                <input
                  required
                  type="datetime-local"
                  value={at}
                  onChange={(e) => setAt(e.target.value)}
                  className={input}
                />
              </label>
              {frequency ? (
                <>
                  <label className="block">
                    Interval
                    <input
                      type="number"
                      min={1}
                      max={365}
                      required
                      value={interval}
                      onChange={(e) => setInterval(Number(e.target.value))}
                      className={input}
                    />
                  </label>
                  <label className="block">
                    End date and time (optional)
                    <input
                      type="datetime-local"
                      min={at}
                      value={end}
                      onChange={(e) => setEnd(e.target.value)}
                      className={input}
                    />
                  </label>
                  <p className="text-muted">Create new issues in To Do. Times use {tz}.</p>
                </>
              ) : (
                !editing && (
                  <label className="block">
                    Private note
                    <input
                      maxLength={500}
                      className={input}
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                    />
                  </label>
                )
              )}
              <div className="flex gap-2">
                <Button size="sm" type="submit" variant="primary" loading={mutate.isPending}>
                  {editing ? "Save time" : frequency ? "Start series" : "Set reminder"}
                </Button>
                {editing && (
                  <Button type="button" size="sm" onClick={reset}>
                    Cancel
                  </Button>
                )}
              </div>
            </fieldset>
          </form>
        </div>
      )}
    </details>
  );
}
