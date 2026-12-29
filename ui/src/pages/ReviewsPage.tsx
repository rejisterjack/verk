import {locale as regionalLocale} from "../lib/localization";
import { useState } from "react";
import { useOutletContext, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, userMessage, type Team } from "../lib/api";
import { Badge, Button, LoadError, PageHeader } from "../components/UI";

type Review = {
  id: string;
  title: string;
  provider: string;
  repository: string;
  externalNumber: number;
  headSha: string;
  baseSha: string;
  status: string;
  checksStatus: string;
};
type Anchor = { id: string; filePath: string; lineNumber: number; headSha: string };
type Detail = Review & {
  diffSummary: string;
  scan?: {
    id: string;
    engine: string;
    actorId?: string;
    addedLines: number;
    findingCount: number;
    createdAt: string;
  };
  threads: (Anchor & { body: string; resolvedAt: string | null })[];
  findings: (Anchor & {
    criterion: string;
    message: string;
    severity: string;
    status: string;
    dismissReason?: string;
    reportedById?: string;
    scanId?: string;
    decidedById?: string;
  })[];
};
type Command = { path: string; body?: unknown; method?: string; after?: () => void };
const field = "mt-1 block w-full min-w-0 rounded-md border border-separator bg-background px-2 py-1.5";
const card = "space-y-3 rounded-lg border border-separator bg-surface p-4";
const hint = "text-[12px] text-muted";

export default function ReviewsPage() {
  const { team } = useOutletContext<{ team: Team }>();
  return (
    <div className="flex h-full min-w-0 flex-col">
      <PageHeader title="Code reviews" />
      {team.role === "GUEST" ? (
        <p className="p-5">Team membership is required to access code reviews.</p>
      ) : (
        <Inbox key={team.id} team={team} />
      )}
    </div>
  );
}

function Inbox({ team }: { team: Team }) {
  const [params, setParams] = useSearchParams();
  const [editing, setEditing] = useState(false);
  const [filter, setFilter] = useState("open");
  const client = useQueryClient();
  const admin = ["ADMIN", "OWNER"].includes(team.role);
  const base = "/api/teams/" + team.id + "/reviews";
  const key = ["code-reviews", team.id];
  const list = useQuery({
    queryKey: [...key, "list"],
    queryFn: () => apiFetch<{ reviews: Review[] }>(base),
  });
  const items = list.data?.reviews.filter((r) => filter === "all" || r.status === filter) ?? [];
  const selection = params.get("review") ?? items[0]?.id;
  const path = "/" + encodeURIComponent(selection ?? "");
  const detail = useQuery({
    queryKey: [...key, "detail", selection],
    enabled: !!selection,
    queryFn: () => apiFetch<Detail>(base + path),
  });
  const review = detail.data;
  const action = useMutation({
    mutationFn: ({ path, body, method = "POST" }: Command) =>
      apiFetch<{ id: string }>(base + path, { method, body: JSON.stringify(body) }),
    onSuccess: async (result, command) => {
      command.after?.();
      if (!command.path) {
        setEditing(false);
        setFilter("open");
        setParams({ review: result.id });
      }
      await client.invalidateQueries({ queryKey: key });
    },
  });
  const choose = (id?: string) => {
    setParams(id ? { review: id } : {});
    setEditing(false);
    action.reset();
  };
  return (
    <div className="grid min-h-0 flex-1 overflow-auto text-[13px] md:grid-cols-[minmax(14rem,28%)_1fr]">
      <aside className="space-y-3 border-b border-separator p-3 md:overflow-auto md:border-r md:border-b-0">
        <div className="flex items-center justify-between gap-2">
          <select
            aria-label="Filter reviews"
            value={filter}
            className="rounded-md border border-separator bg-background p-1"
            onChange={(e) => {
              setFilter(e.target.value);
              choose();
            }}
          >
            <option value="open">Open</option>
            <option value="approved">Approved</option>
            <option value="all">All reviews</option>
          </select>
          {admin && (
            <Button
              onClick={() => {
                setParams({});
                setEditing(true);
                action.reset();
              }}
            >
              New review
            </Button>
          )}
        </div>
        {list.isError ? (
          <LoadError query={list} />
        ) : list.isPending ? (
          <p role="status">Loading reviews…</p>
        ) : !items.length ? (
          <p className={hint}>No matching reviews.</p>
        ) : (
          items.map((r) => (
            <button
              type="button"
              key={r.id}
              aria-current={selection === r.id && !editing ? "true" : undefined}
              className="block w-full rounded-md p-2 text-left break-words hover:bg-default aria-current:bg-default"
              onClick={() => choose(r.id)}
            >
              <span className={hint}>
                {r.repository} #{r.externalNumber}
              </span>
              <span className="block font-medium">{r.title}</span>
              <span className={hint}>
                {r.status} · checks {r.checksStatus}
              </span>
            </button>
          ))
        )}
      </aside>
      <div className="min-w-0 space-y-4 p-4 md:overflow-auto md:p-6">
        {action.isError && (
          <p role="alert" className="text-danger">
            {userMessage(action.error)}
          </p>
        )}
        {editing && admin ? (
          <ReviewEditor
            current={params.has("review") ? review : undefined}
            cancel={() => setEditing(false)}
            save={(body) => action.mutate({ path: "", body })}
            busy={action.isPending}
          />
        ) : detail.isError ? (
          <LoadError query={detail} />
        ) : review ? (
          <ReviewBody
            key={review.id + review.headSha}
            review={review}
            admin={admin}
            busy={action.isPending}
            edit={() => {
              setParams({ review: review.id });
              setEditing(true);
            }}
            submit={(command) => action.mutate({ ...command, path: path + command.path })}
          />
        ) : (
          <p className={hint}>
            {selection ? "Loading review?" : "Select a review to read the diff and join the discussion."}
          </p>
        )}
      </div>
    </div>
  );
}

function ReviewEditor({
  current,
  cancel,
  save,
  busy,
}: {
  current?: Detail;
  cancel: () => void;
  save: (body: unknown) => void;
  busy: boolean;
}) {
  return (
    <form
      className={card}
      onSubmit={(event) => {
        event.preventDefault();
        const data = Object.fromEntries(new FormData(event.currentTarget));
        save({
          ...data,
          externalNumber: Number(data.externalNumber),
          provider: current?.provider ?? "local",
        });
      }}
    >
      <h2 className="font-semibold">{current ? "Update snapshot" : "New local review"}</h2>
      <p className={hint}>
        Paste a unified diff for your team. Saving a snapshot opens the review for discussion. Approval
        stays in Verk.
      </p>
      <label className="block">
        Title
        <input className={field} name="title" defaultValue={current?.title} required />
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label>
          Repository
          <input
            className={field}
            readOnly={!!current}
            name="repository"
            defaultValue={current?.repository}
            required
          />
        </label>
        <label>
          Review number
          <input
            className={field}
            readOnly={!!current}
            name="externalNumber"
            type="number"
            min={1}
            defaultValue={current?.externalNumber}
            required
          />
        </label>
        <label>
          Base revision
          <input className={field} name="baseSha" defaultValue={current?.baseSha} required />
        </label>
        <label>
          Head revision
          <input className={field} name="headSha" defaultValue={current?.headSha} required />
        </label>
      </div>
      <label className="block">
        Reported checks
        <select name="checksStatus" className={field} defaultValue="pending">
          <option value="pending">Pending</option>
          <option value="passing">Passing</option>
          <option value="failing">Failing</option>
        </select>
      </label>
      <label className="block">
        Diff
        <textarea
          name="diffSummary"
          rows={10}
          required
          maxLength={500000}
          className={field + " font-mono text-xs"}
          defaultValue={current?.diffSummary}
        />
      </label>
      <div className="flex gap-2">
        <Button type="submit" loading={busy} variant="primary">
          Save snapshot
        </Button>
        <Button onClick={cancel}>Cancel</Button>
      </div>
    </form>
  );
}

function ReviewBody({
  review: r,
  admin,
  busy,
  submit,
  edit,
}: {
  review: Detail;
  admin: boolean;
  busy: boolean;
  submit: (command: Command) => void;
  edit: () => void;
}) {
  const [finding, setFinding] = useState(false);
  const open = r.status === "open";
  const blocked =
    r.checksStatus !== "passing" ||
    r.threads.some((t) => !t.resolvedAt) ||
    r.findings.some((f) => f.severity === "error" && f.status === "open");
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 break-all">
          <p className={hint}>
            {r.repository} #{r.externalNumber} · {r.baseSha.slice(0, 10)} → {r.headSha.slice(0, 10)}
            {r.provider !== "local" &&
              ` · ${r.provider.replaceAll("_", " ")} (local approval gate pinned to head SHA)`}
          </p>
          <h2 className="mt-1 text-base font-semibold">{r.title}</h2>
        </div>
        <Badge>{r.status}</Badge>
        {admin && <Button onClick={edit}>Update snapshot</Button>}
      </div>
      <div className={card}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">Changes</h3>
          <span className={hint}>Checks {r.checksStatus}</span>
        </div>
        <pre className="max-h-96 overflow-auto rounded-md bg-background p-3 font-mono text-xs">
          {typeof r.diffSummary === "string" ? r.diffSummary : "No diff supplied."}
        </pre>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className={hint}>
            Local review checks added lines for conflict markers, debugging statements and trailing
            whitespace.
          </p>
          {open && !r.scan && (
            <Button
              size="xs"
              disabled={busy || typeof r.diffSummary !== "string" || !r.diffSummary.trim()}
              onClick={() => submit({ path: "/scan", body: { expectedHeadSha: r.headSha } })}
            >
              Scan unified diff
            </Button>
          )}
        </div>
        {r.scan && (
          <p className={hint + " break-all"}>
            {r.scan.engine} · {r.scan.addedLines.toLocaleString(regionalLocale)} added lines ·{" "}
            {r.scan.findingCount.toLocaleString(regionalLocale)} findings · {new Date(r.scan.createdAt).toLocaleString(regionalLocale)}{" "}
            · Requested by {r.scan.actorId ?? "former member"}
          </p>
        )}
      </div>
      <section className={card}>
        <h3 className="font-semibold">Discussion and findings</h3>
        {!r.threads.length && !r.findings.length && <p className={hint}>No comments yet.</p>}
        {r.threads.map((t) => (
          <div key={t.id} className="space-y-1 border-t border-separator pt-3 break-words">
            <p className={hint}>
              {t.filePath} · line {t.lineNumber}
              {t.headSha !== r.headSha ? " · previous revision" : ""}
            </p>
            <p className="whitespace-pre-wrap">{t.body}</p>
            {t.resolvedAt ? (
              <span className={hint}>Resolved</span>
            ) : (
              open && (
                <Button disabled={busy} onClick={() => submit({ path: "/threads/" + t.id + "/resolve" })}>
                  Resolve thread
                </Button>
              )
            )}
          </div>
        ))}
        {r.findings.map((f) => (
          <div className="space-y-2 border-t border-separator pt-3 break-words" key={f.id}>
            <p className={hint}>
              {f.filePath} · line {f.lineNumber} · {f.severity} · {f.status}{" "}
              {f.headSha !== r.headSha ? "· previous revision" : ""}
            </p>
            <p>
              <strong>{f.criterion}</strong> {f.message}
            </p>
            {f.reportedById && (
              <p className={hint + " break-all"}>
                {f.scanId ? "Scan requested" : "Reported"} by {f.reportedById}
                {f.decidedById ? " · Decision by " + f.decidedById : ""}
              </p>
            )}
            {f.dismissReason && <p className={hint}>{f.dismissReason}</p>}
            {open && f.status === "open" && (
              <form
                className="flex flex-wrap items-end gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  submit({
                    path: "/findings/" + f.id,
                    method: "PATCH",
                    body: { decision: "dismiss", reason: new FormData(event.currentTarget).get("reason") },
                  });
                }}
              >
                <Button
                  disabled={busy}
                  onClick={() =>
                    submit({ path: "/findings/" + f.id, method: "PATCH", body: { decision: "resolve" } })
                  }
                >
                  Resolve
                </Button>
                <label className="min-w-0 flex-1">
                  Reason for dismissal
                  <input name="reason" className={field} required />
                </label>
                <Button disabled={busy} type="submit">
                  Dismiss
                </Button>
              </form>
            )}
          </div>
        ))}
        {open && (
          <form
            className="space-y-3 border-t border-separator pt-3"
            onSubmit={(event) => {
              event.preventDefault();
              const form = event.currentTarget;
              const data = Object.fromEntries(new FormData(form));
              submit({
                path: finding ? "/findings" : "/threads",
                body: { ...data, lineNumber: Number(data.lineNumber), expectedHeadSha: r.headSha },
                after: () => form.reset(),
              });
            }}
          >
            <div className="grid gap-2 sm:grid-cols-[1fr_6rem]">
              <label>
                File path
                <input className={field} name="filePath" required />
              </label>
              <label>
                Line
                <input className={field} type="number" min={1} name="lineNumber" required />
              </label>
            </div>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={finding} onChange={(e) => setFinding(e.target.checked)} />
              Record a finding
            </label>
            {finding && (
              <div className="grid gap-2 sm:grid-cols-2">
                <label>
                  Criterion
                  <input className={field} required name="criterion" />
                </label>
                <label>
                  Severity
                  <select name="severity" className={field}>
                    <option value="info">Info</option>
                    <option value="warning">Warning</option>
                    <option value="error">Blocking error</option>
                  </select>
                </label>
              </div>
            )}
            <label className="block">
              Comment
              <textarea className={field} name={finding ? "message" : "body"} rows={3} required />
            </label>
            <Button type="submit" loading={busy}>
              {finding ? "Add finding" : "Post comment"}
            </Button>
          </form>
        )}
      </section>
      {admin && open && (
        <section className={card}>
          <p className={hint}>
            {blocked
              ? "Approval requires passing checks, resolved threads and no blocking errors."
              : "Approval records this revision in Verk. The repository stays unchanged."}
          </p>
          <Button
            variant="primary"
            disabled={blocked || busy}
            onClick={() => submit({ path: "/approve", body: { expectedHeadSha: r.headSha } })}
          >
            Approve revision {r.headSha.slice(0, 10)}
          </Button>
        </section>
      )}
    </>
  );
}