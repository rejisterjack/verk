import {locale as regionalLocale} from "../lib/localization";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, userMessage, type Team } from "../lib/api";
import { Button, LoadError } from "./UI";

type Allocation = { userId: string; name: string; points: number | null; daysOff: number };
type Day = {
  date: string;
  working: boolean;
  remaining: number | null;
  scope: number | null;
  ideal: number | null;
  unestimated: number | null;
};
type Plan = {
  version: number;
  closed: boolean;
  timezone: string;
  workingDays: number;
  capacity: number;
  skipWeeks: number;
  exceptionDates: string[];
  members: Allocation[];
  series: Day[];
};
const input = "rounded-md border border-separator bg-field-background px-2 py-1 text-foreground";
export function CycleCapacity({ team, id }: { team: Team; id: string }) {
  const path =
    "/api/teams/" + encodeURIComponent(team.id) + "/cycles/" + encodeURIComponent(id) + "/capacity";
  const key = ["capacity", team.id, id];
  const client = useQueryClient();
  const plan = useQuery({ queryKey: key, queryFn: () => apiFetch<Plan>(path) });
  const save = useMutation({
    mutationFn: (body: unknown) => apiFetch<Plan>(path, { method: "PUT", body: JSON.stringify(body) }),
    onSuccess: (data) => {
      client.setQueryData(key, data);
      void client.invalidateQueries({ queryKey: ["analytics"] });
    },
  });
  if (plan.isError) return <LoadError query={plan} />;
  const data = plan.data;
  if (!data) return <p>Loading cycle plan…</p>;
  const current = data.series.filter((d) => d.remaining !== null).at(-1);
  const max = Math.max(1, data.capacity, ...data.series.map((d) => d.scope ?? 0));
  const x = (i: number) => 8 + (i * 584) / Math.max(1, data.series.length - 1);
  const y = (v: number) => 122 - (v * 114) / max;
  const line = (key: "remaining" | "ideal") =>
    data.series.map((d, i) => (d[key] === null ? "" : x(i) + "," + y(d[key] ?? 0))).join(" ");
  return (
    <section className="my-4 space-y-3 rounded-lg border border-separator bg-surface p-3 text-[12px]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">Burndown · {data.timezone}</h3>
        <span>
          {data.capacity} capacity points · {data.workingDays} working days
        </span>
      </div>
      {current && (
        <p
          className={
            (current.remaining ?? 0) > data.capacity && data.capacity > 0
              ? "text-warning"
              : "text-foreground"
          }
        >
          {current.remaining} points remaining of {current.scope} · {current.unestimated} open issues
          without estimates
        </p>
      )}
      <figure>
        <svg
          viewBox="0 0 600 134"
          className="w-full"
          role="img"
          aria-label="Remaining points and ideal burndown by working day. Daily values are listed below."
        >
          {data.series.map(
            (day, i) =>
              !day.working && (
                <line
                  key={day.date}
                  className="text-muted opacity-20"
                  x1={x(i)}
                  x2={x(i)}
                  y1="6"
                  y2="122"
                  stroke="currentColor"
                  strokeWidth={Math.min(28, 584 / data.series.length)}
                />
              ),
          )}
          <path className="text-muted" d="M8 6V122H592" fill="none" stroke="currentColor" />
          <polyline
            points={line("ideal")}
            fill="none"
            stroke="currentColor"
            strokeDasharray="4 4"
            className="text-muted"
          />
          <polyline
            points={line("remaining")}
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            className="text-accent"
          />
          {data.series.map(
            (d, i) =>
              d.remaining !== null && (
                <circle
                  key={d.date}
                  cx={x(i)}
                  cy={y(d.remaining)}
                  r={2}
                  fill="currentColor"
                  className="text-accent"
                >
                  <title>
                    {d.date} · {d.remaining} points remaining
                  </title>
                </circle>
              ),
          )}
        </svg>
        <figcaption className="flex flex-wrap justify-between gap-2 text-muted">
          <span>{data.series[0]?.date}</span>
          <span>
            <span className="text-accent">Remaining points</span> · Dashed line shows ideal pace · Shading
            marks days off
          </span>
          <span>{data.series.at(-1)?.date}</span>
        </figcaption>
      </figure>
      <details>
        <summary className="cursor-pointer">Daily values</summary>
        <div className="max-h-52 overflow-auto">
          <table className="w-full text-left tabular-nums">
            <thead>
              <tr>
                <th>Day</th>
                <th>Scope</th>
                <th>Remaining</th>
                <th>Ideal</th>
                <th>Unestimated</th>
              </tr>
            </thead>
            <tbody>
              {data.series.map((d) => (
                <tr key={d.date}>
                  <td>
                    {d.date}
                    {d.working ? "" : " · Off"}
                  </td>
                  <td>{d.scope ?? "—"}</td>
                  <td>{d.remaining ?? "—"}</td>
                  <td>{d.ideal?.toLocaleString(regionalLocale, { maximumFractionDigits: 1 }) ?? "—"}</td>
                  <td>{d.unestimated ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
      <Editor
        key={data.version}
        data={data}
        admin={!data.closed && ["ADMIN", "OWNER"].includes(team.role)}
        submit={save.mutate}
        busy={save.isPending}
      />
      {save.isError && (
        <p className="text-danger" role="alert">
          {userMessage(save.error)}
        </p>
      )}
      {save.isSuccess && (
        <p role="status" className="text-success">
          Capacity saved
        </p>
      )}
    </section>
  );
}
function Editor({
  data,
  admin,
  busy,
  submit,
}: {
  data: Plan;
  admin: boolean;
  busy: boolean;
  submit: (v: unknown) => void;
}) {
  const [weeks, setWeeks] = useState(data.skipWeeks);
  const [off, setOff] = useState(data.exceptionDates);
  const [people, setPeople] = useState(data.members);
  function edit(userId: string, patch: Partial<Allocation>) {
    setPeople((prev) => prev.map((p) => (p.userId === userId ? { ...p, ...patch } : p)));
  }
  return (
    <details>
      <summary className="cursor-pointer font-semibold">Capacity and exceptions</summary>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit({
            version: data.version,
            skipWeeks: weeks,
            exceptionDates: off,
            members: people
              .filter((p) => p.points !== null)
              .map(({ userId, points, daysOff }) => ({ userId, points, daysOff })),
          });
        }}
      >
        <fieldset className="mt-3 space-y-3" disabled={!admin || busy}>
          <p className="text-muted">
            Enter net points available after leave. Leave points blank to remove an allocation.
          </p>
          <div className="max-h-52 space-y-2 overflow-auto">
            {people.map((p) => (
              <div className="flex flex-wrap items-center gap-3" key={p.userId}>
                <span className="min-w-24 flex-1 truncate">{p.name}</span>
                <label>
                  Points{" "}
                  <input
                    aria-label={p.name + " points"}
                    className={input + " w-20"}
                    type="number"
                    min={0}
                    max={10000}
                    value={p.points ?? ""}
                    onChange={(e) =>
                      edit(
                        p.userId,
                        e.target.value ? { points: Number(e.target.value) } : { points: null, daysOff: 0 },
                      )
                    }
                  />
                </label>
                <label>
                  Days off{" "}
                  <input
                    aria-label={p.name + " days off"}
                    disabled={p.points === null}
                    className={input + " w-16"}
                    type="number"
                    min={0}
                    max={data.series.length}
                    value={p.daysOff}
                    onChange={(e) => edit(p.userId, { daysOff: Number(e.target.value) })}
                  />
                </label>
              </div>
            ))}
          </div>
          <label className="block">
            Skip weeks before the next cycle{" "}
            <input
              className={input + " w-20"}
              type="number"
              min={0}
              max={52}
              value={weeks}
              onChange={(e) => setWeeks(Number(e.target.value))}
            />
          </label>
          <label className="block">
            Team day off{" "}
            <select className={input} value="" onChange={(e) => setOff([...off, e.target.value].sort())}>
              <option disabled value="">
                Choose date
              </option>
              {data.series
                .filter((d) => !off.includes(d.date))
                .map((d) => (
                  <option key={d.date}>{d.date}</option>
                ))}
            </select>
          </label>
          <div className="flex flex-wrap gap-1">
            {off.map((date) => (
              <Button
                key={date}
                size="xs"
                type="button"
                onClick={() => setOff(off.filter((d) => d !== date))}
              >
                {date}
                {admin ? " ×" : ""}
              </Button>
            ))}
          </div>
          {admin && (
            <Button type="submit" variant="primary" size="sm" loading={busy}>
              Save capacity
            </Button>
          )}
        </fieldset>
      </form>
    </details>
  );
}
