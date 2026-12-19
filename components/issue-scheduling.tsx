"use client";
import type { issueSchedules } from "@/lib/services/issue-schedules";

import { useState, useTransition } from "react";

import { editSchedule } from "@/lib/actions/issue-schedules";

const control =
  "rounded-md border border-separator bg-surface px-2 py-1.5 text-xs text-foreground";
const action =
  "rounded-md px-2 py-1.5 text-xs text-accent hover:bg-default disabled:opacity-50";

function dateValue(input: FormData, name: string) {
  const value = String(input.get(name) ?? "");

  return value ? new Date(value).toISOString() : null;
}
function localTime(date: Date) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
}
function timestamp(date: Date) {
  return (
    <time suppressHydrationWarning dateTime={date.toISOString()}>
      {date.toLocaleString(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      })}
    </time>
  );
}

export function IssueScheduling({
  teamSlug,
  issueId,
  schedules,
}: {
  teamSlug: string;
  issueId: string;
  schedules: NonNullable<Awaited<ReturnType<typeof issueSchedules>>>;
}) {
  const { reminders, repeat } = schedules;
  const [busy, start] = useTransition();
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  function submit(input: unknown, success: string, form?: HTMLFormElement) {
    if (busy) return;
    setError("");
    setNotice("");
    start(async () => {
      try {
        const result = await editSchedule(teamSlug, issueId, input);

        if (!result.ok) {
          setError(result.error);

          return;
        }
        form?.reset();
        setNotice(success);
      } catch {
        setError("Schedule unavailable. Check your connection and try again.");
      }
    });
  }

  return (
    <details className="border-b border-separator px-4 py-2 text-xs">
      <summary className="cursor-pointer text-muted hover:text-foreground">
        Reminders{reminders.length ? " (" + reminders.length + ")" : ""}
        {repeat
          ? " · " +
            (repeat.paused
              ? "Series paused"
              : "Repeats " + repeat.frequency.toLowerCase())
          : schedules.canRepeat
            ? " · Set recurrence"
            : ""}
      </summary>
      <div className="grid gap-5 py-3 md:grid-cols-2">
        <section className="min-w-0 space-y-2">
          <h3 className="font-medium">Remind me in Inbox</h3>
          <form
            className="flex flex-wrap gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              const form = e.currentTarget,
                data = new FormData(form);

              submit(
                {
                  action: "remind",
                  at: dateValue(data, "at"),
                  note: data.get("note"),
                },
                "Reminder scheduled.",
                form,
              );
            }}
          >
            <input
              required
              aria-label="Reminder time"
              className={control}
              name="at"
              type="datetime-local"
            />
            <input
              aria-label="Reminder note"
              className={control}
              maxLength={500}
              name="note"
              placeholder="Note (optional)"
            />
            <button className={action} disabled={busy} type="submit">
              Set reminder
            </button>
          </form>
          {reminders.map((r) => (
            <form
              key={r.id + "-" + r.revision}
              className="flex flex-wrap items-center gap-1"
              onSubmit={(e) => {
                e.preventDefault();
                submit(
                  {
                    action: "reschedule",
                    id: r.id,
                    revision: r.revision,
                    at: dateValue(new FormData(e.currentTarget), "at"),
                  },
                  "Reminder changed.",
                );
              }}
            >
              {r.note && <span className="w-full break-words">{r.note}</span>}
              <input
                required
                suppressHydrationWarning
                aria-label="New reminder time"
                className={control}
                defaultValue={localTime(r.remindAt)}
                name="at"
                type="datetime-local"
              />
              <button className={action} disabled={busy} type="submit">
                Reschedule
              </button>
              <button
                className={action}
                disabled={busy}
                type="button"
                onClick={() =>
                  submit({ action: "cancel", id: r.id }, "Reminder removed.")
                }
              >
                Cancel
              </button>
            </form>
          ))}
        </section>
        {(schedules.canRepeat || repeat) && (
          <section className="space-y-2">
            <h3 className="font-medium">Recurring issue</h3>
            {repeat ? (
              <div className="space-y-1">
                <p>
                  {repeat.paused ? "Paused" : "Next issue"} ·{" "}
                  {timestamp(repeat.nextAt)} · {repeat.timeZone}
                </p>
                <p className="text-muted">
                  Interval {repeat.every} · {repeat.frequency.toLowerCase()}
                  {repeat.endsAt && <> · Ends {timestamp(repeat.endsAt)}</>}
                </p>
                {repeat.canManage ? (
                  <div className="flex gap-2">
                    <button
                      className={action}
                      disabled={busy}
                      type="button"
                      onClick={() =>
                        submit(
                          {
                            action: repeat.paused ? "resume" : "pause",
                            id: repeat.id,
                            revision: repeat.revision,
                          },
                          "Series updated.",
                        )
                      }
                    >
                      {repeat.paused ? "Resume" : "Pause"}
                    </button>
                    <button
                      className={action}
                      disabled={busy}
                      type="button"
                      onClick={() => {
                        if (
                          window.confirm(
                            "Stop creating future issues? Existing issues will be kept.",
                          )
                        )
                          submit(
                            {
                              action: "stop",
                              id: repeat.id,
                              revision: repeat.revision,
                            },
                            "Series stopped.",
                          );
                      }}
                    >
                      Stop repeating
                    </button>
                  </div>
                ) : (
                  <p className="text-muted">
                    The scheduler or a team admin can edit this series.
                  </p>
                )}
              </div>
            ) : (
              <>
                <p className="text-muted">
                  Each occurrence creates a Todo from this issue’s current
                  title, description, priority, labels, project and assignee.
                  Times follow your current time zone.
                </p>
                <form
                  className="flex flex-wrap items-end gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const f = e.currentTarget,
                      data = new FormData(f);

                    submit(
                      {
                        action: "repeat",
                        frequency: data.get("frequency"),
                        every: Number(data.get("every")),
                        at: dateValue(data, "at"),
                        endsAt: dateValue(data, "end"),
                        timeZone:
                          Intl.DateTimeFormat().resolvedOptions().timeZone,
                      },
                      "Series scheduled.",
                      f,
                    );
                  }}
                >
                  <label className="grid gap-1">
                    Every
                    <input
                      required
                      className={control + " w-16"}
                      defaultValue="1"
                      max="365"
                      min="1"
                      name="every"
                      type="number"
                    />
                  </label>
                  <select
                    aria-label="Repeat frequency"
                    className={control}
                    defaultValue="WEEKLY"
                    name="frequency"
                  >
                    <option value="DAILY">Days</option>
                    <option value="WEEKLY">Weeks</option>
                    <option value="MONTHLY">Months</option>
                    <option value="YEARLY">Years</option>
                  </select>
                  <label className="grid gap-1">
                    First issue
                    <input
                      required
                      className={control}
                      name="at"
                      type="datetime-local"
                    />
                  </label>
                  <label className="grid gap-1">
                    End (optional)
                    <input
                      className={control}
                      name="end"
                      type="datetime-local"
                    />
                  </label>
                  <button className={action} disabled={busy} type="submit">
                    Start series
                  </button>
                </form>
              </>
            )}
          </section>
        )}
      </div>
      <div className="text-muted" role="status">
        {busy ? "Saving…" : notice}
      </div>
      {error && (
        <p className="text-danger" role="alert">
          {error}
        </p>
      )}
    </details>
  );
}
