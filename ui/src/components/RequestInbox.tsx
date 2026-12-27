import {locale as regionalLocale} from "../lib/localization";
import { useState } from "react";
import { useLocation } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiFetch, type Team, userMessage, VerkApiError } from "../lib/api";
import { Button, LoadError } from "./UI";

type Conversation = {
  hasEmail: boolean;
  emailVerified: boolean;
  title: string;
  approvalStatus: string;
  issueStatus: string | null;
  messages: { id: string; author: string; time: string; body: string }[];
};
type RequestRow = {
  verifiedEmail?: string | null;
  id: string;
  title: string;
  description: string;
  approvalStatus: string;
};
type Portal = { id: string; heading: string; enabled: boolean };
const field = "w-full min-w-0 rounded-md border border-separator bg-background px-3 py-2";
const status = (value: string) => value.toLowerCase().replaceAll("_", " ");

function Messages({
  url,
  credentials,
}: {
  url: string;
  credentials?: { requestId: string; statusToken: string };
}) {
  const client = useQueryClient();
  const key = ["conversation", url, credentials?.requestId];
  const send = (message?: string) =>
    apiFetch<Conversation>(url, { method: "POST", body: JSON.stringify({ ...credentials, message }) });
  const [text, setText] = useState("");
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState("");
  const verify = useMutation({
    mutationFn: (sendCode: boolean) =>
      apiFetch<{ verified?: boolean; sent?: boolean }>("/api/ask-status/verify", {
        method: "POST",
        body: JSON.stringify({ ...credentials, code: sendCode ? undefined : code.trim() }),
      }),
    onSuccess: (result) => {
      if (result.sent) setSent(true);
      if (result.verified) {
        setCode("");
        void client.invalidateQueries({ queryKey: key });
      }
    },
  });
  const data = useQuery({
    queryKey: key,
    queryFn: () => send(),
    retry: false,
    gcTime: 0,
    refetchOnMount: "always",
  });
  const reply = useMutation({
    mutationFn: () => send(text.trim()),
    onSuccess: (result) => {
      client.setQueryData(key, result);
      setText("");
    },
  });
  if (data.isError) {
    if (credentials && data.error instanceof VerkApiError && data.error.status === 404)
      return (
        <p role="alert">This private link is invalid or has been revoked. Contact the team for help.</p>
      );
    return <LoadError query={data} />;
  }
  if (!data.data) return <p role="status">Loading conversation…</p>;
  const record = data.data;
  return (
    <div className="space-y-3 break-words text-[13px]">
      {credentials && <h2 className="font-semibold">{record.title}</h2>}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="capitalize text-muted">{status(record.issueStatus ?? record.approvalStatus)}</span>
        <Button size="xs" loading={data.isFetching} onClick={() => void data.refetch()}>
          Refresh
        </Button>
      </div>
      {credentials &&
        record.hasEmail &&
        (record.emailVerified ? (
          <p className="text-success">Email verified</p>
        ) : (
          <form
            className="space-y-2 rounded-lg border border-separator p-3"
            onSubmit={(e) => {
              e.preventDefault();
              verify.mutate(false);
            }}
          >
            <h3 className="font-medium">Verify your email</h3>
            <p className="text-muted">
              Share your verified address with the team. You can still track this request without verifying.
            </p>
            <Button loading={verify.isPending} onClick={() => verify.mutate(true)}>
              {sent ? "Resend code" : "Email a code"}
            </Button>
            {sent && <p role="status">Check your email. The latest code expires in 10 minutes.</p>}
            <label className="block">
              Verification code
              <input
                autoComplete="one-time-code"
                className={field + " mt-1"}
                value={code}
                maxLength={12}
                onChange={(e) => setCode(e.target.value)}
                required
              />
            </label>
            {verify.isError && (
              <p role="alert" className="text-danger">
                {verify.error instanceof VerkApiError && verify.error.status === 503
                  ? "Email delivery unavailable. You can keep using this link."
                  : verify.error instanceof VerkApiError && verify.error.status === 429
                    ? "Too many attempts. Try again in 10 minutes."
                    : "Could not verify. Use the latest code or request a new one."}
              </p>
            )}
            <Button disabled={verify.isPending || code.trim().length !== 12} type="submit">
              Verify address
            </Button>
          </form>
        ))}
      {record.messages.map((m) => (
        <div key={m.id} className="rounded-lg bg-default p-3">
          <p className="mb-1 text-xs text-muted">
            {m.author === "member" ? "Team" : "Requester"} · {new Date(m.time).toLocaleString(regionalLocale)}
          </p>
          <p className="whitespace-pre-wrap">{m.body}</p>
        </div>
      ))}
      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          reply.mutate();
        }}
      >
        <label className="block">
          {credentials ? "Message the team" : "Reply to the requester"}
          <textarea
            className={field + " mt-1"}
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={3}
            maxLength={4000}
            required
          />
        </label>
        {reply.isError && <p role="alert">{userMessage(reply.error)}</p>}
        <Button type="submit" variant="primary" loading={reply.isPending} disabled={!text.trim()}>
          Send message
        </Button>
      </form>
    </div>
  );
}

export default function RequestStatus() {
  const { hash } = useLocation();
  const [requestId, statusToken] = hash.slice(1).split(".");
  return (
    <main className="h-full overflow-y-auto bg-background p-5">
      <div className="mx-auto mt-10 max-w-xl space-y-5 rounded-xl border border-separator bg-surface p-6">
        <h1 className="text-lg font-semibold">Request status</h1>
        {requestId && statusToken ? (
          <Messages key={hash} url="/api/ask-status" credentials={{ requestId, statusToken }} />
        ) : (
          <p role="alert">Open the full private link provided when you submitted your request.</p>
        )}
      </div>
    </main>
  );
}

export function RequestInbox({ team }: { team: Team }) {
  const [open, setOpen] = useState(false);
  const [selected, select] = useState("");
  const [link, setLink] = useState("");
  const base = "/api/teams/" + team.id;
  const client = useQueryClient();
  const requests = useQuery({
    queryKey: ["requests", team.id],
    enabled: open,
    queryFn: () => apiFetch<RequestRow[]>(base + "/requests"),
  });
  const forms = useQuery({
    queryKey: ["forms", team.id],
    enabled: open,
    queryFn: () => apiFetch<Portal[]>(base + "/ask-forms"),
  });
  const action = useMutation({
    mutationFn: ({ path, method, body }: { path: string; method: string; body?: unknown }) =>
      apiFetch<{ token?: string }>(base + path, { method, body: JSON.stringify(body) }),
    onSuccess: (result) => {
      if (result.token) setLink(new URL("/ask/" + result.token, window.location.origin).href);
      for (const group of ["requests", "forms", "triage", "issues"])
        void client.invalidateQueries({ queryKey: [group, team.id] });
      void client.invalidateQueries({ queryKey: ["conversation", base + "/requests/" + selected] });
    },
  });
  return (
    <details
      className="max-h-[65%] shrink-0 overflow-auto border-b border-separator bg-surface p-3 text-[13px]"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary className="cursor-pointer font-medium">Request forms and conversations</summary>
      {open && (
        <div className="mt-3 grid gap-4 md:grid-cols-2">
          <section className="min-w-0 space-y-3">
            <h2 className="font-semibold">Forms requiring approval</h2>
            <p className="text-xs text-muted">
              Review submissions before creating triage issues. Revoking a form also closes its private
              tracking links.
            </p>
            <form
              className="flex flex-wrap gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                action.mutate({
                  path: "/ask-forms",
                  method: "POST",
                  body: { heading: new FormData(e.currentTarget).get("heading") },
                });
              }}
            >
              <input
                name="heading"
                className={field + " flex-1"}
                aria-label="Form heading"
                placeholder="Form heading"
                required
                maxLength={150}
              />
              <Button type="submit" loading={action.isPending}>
                Create form
              </Button>
            </form>
            {link && (
              <label className="block">
                Save this link now
                <input className={field} value={link} readOnly onFocus={(e) => e.target.select()} />
              </label>
            )}
            {forms.isError && <LoadError query={forms} />}
            {forms.data?.map((form) => (
              <div key={form.id} className="flex items-center justify-between gap-2">
                <span className="min-w-0 break-words">{form.heading}</span>
                {form.enabled ? (
                  <Button
                    variant="danger"
                    disabled={action.isPending}
                    onClick={() => {
                      if (window.confirm("Revoke this form and its tracking links?")) {
                        setLink("");
                        action.mutate({ path: "/ask-forms/" + form.id, method: "DELETE" });
                      }
                    }}
                  >
                    Revoke
                  </Button>
                ) : (
                  <span className="text-muted">Revoked</span>
                )}
              </div>
            ))}
            {action.isError && <p role="alert">{userMessage(action.error)}</p>}
          </section>
          <section className="min-w-0 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-semibold">Requests</h2>
              <Button loading={requests.isFetching} onClick={() => void requests.refetch()}>
                Refresh
              </Button>
            </div>
            {requests.isError && <LoadError query={requests} />}
            {requests.data?.length === 0 && <p className="text-muted">No requests yet.</p>}
            {requests.data?.map((row) => (
              <article
                className="space-y-2 rounded-lg border border-separator bg-background p-3"
                key={row.id}
              >
                <button
                  type="button"
                  className="w-full text-left break-words"
                  aria-expanded={selected === row.id}
                  onClick={() => select(selected === row.id ? "" : row.id)}
                >
                  <span className="font-medium">{row.title}</span> ·{" "}
                  <span className="text-muted">{status(row.approvalStatus)}</span>
                </button>
                {selected === row.id && (
                  <>
                    <p className="whitespace-pre-wrap break-words">{row.description}</p>
                    <p className="text-xs text-muted">
                      {row.verifiedEmail
                        ? "Verified requester · " + row.verifiedEmail
                        : "No verified address"}
                    </p>
                    {row.approvalStatus === "pending" && (
                      <div className="flex flex-wrap gap-2">
                        {[true, false].map((approve) => (
                          <Button
                            key={String(approve)}
                            disabled={action.isPending}
                            variant={approve ? "primary" : "danger"}
                            onClick={() =>
                              action.mutate({
                                path: "/requests/" + row.id,
                                method: "PATCH",
                                body: { approve },
                              })
                            }
                          >
                            {approve ? "Approve and create issue" : "Reject"}
                          </Button>
                        ))}
                      </div>
                    )}
                    <Messages url={base + "/requests/" + row.id} />
                  </>
                )}
              </article>
            ))}
          </section>
        </div>
      )}
    </details>
  );
}
