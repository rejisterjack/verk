import { type FormEvent, useEffect, useState } from "react";
import { workspaceLink } from "../lib/workspaceLinks";
import { Link, useLocation, useNavigate, useOutletContext, useParams } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiFetch, type Team, userMessage, VerkApiError } from "../lib/api";
import { IconIssues } from "../components/Icons";
import { Badge, Button, EmptyState, LoadError, PageHeader, SkeletonRows } from "../components/UI";

export function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await apiFetch("/api/auth/forgot-password", {
        method: "POST",
        body: JSON.stringify({ email: email.trim() }),
      });
      setSent(true);
    } catch (err) {
      setError(userMessage(err, "Could not request password reset."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="verk-scroll-thin flex h-full min-h-0 flex-1 flex-col items-center overflow-y-auto bg-background px-6 py-16">
      <div className="my-auto w-full max-w-[360px] rounded-xl border border-separator bg-surface p-6">
        <h1 className="text-[20px] font-semibold text-foreground">Reset your password</h1>
        <p className="mt-1 text-[13px] text-muted">
          Enter your email to generate a one-time recovery token for your local Verk account.
        </p>
        {error && (
          <div
            className="mt-4 rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-[12px] text-danger-soft-foreground"
            role="alert"
          >
            {error}
          </div>
        )}
        {sent ? (
          <div className="mt-5 space-y-4">
            <p className="rounded-md border border-separator bg-background p-3 text-[13px] text-foreground">
              If mail delivery is configured and <span className="font-medium">{email}</span> has an
              account, check your email. Open the link on this device within one hour.
            </p>
            <Link className="inline-block text-[13px] font-medium text-accent hover:underline" to="/login">
              Back to sign in
            </Link>
          </div>
        ) : (
          <form className="mt-5 space-y-4" onSubmit={onSubmit}>
            <div>
              <label className="block text-[12px] font-medium text-foreground" htmlFor="reset-email">
                Email
              </label>
              <input
                className="mt-1 h-9 w-full rounded-md border border-separator bg-field-background px-3 text-[14px] text-foreground focus:border-accent focus:outline-none"
                id="reset-email"
                onChange={(e) => setEmail(e.target.value)}
                required
                type="email"
                value={email}
              />
            </div>
            <Button className="w-full" disabled={busy} type="submit" variant="primary">
              {busy ? "Requesting…" : "Request password reset"}
            </Button>
            <div className="text-center text-[12px] text-muted">
              <Link className="text-accent hover:underline" to="/login">
                Back to sign in
              </Link>
            </div>
          </form>
        )}
      </div>
    </main>
  );
}

export function ResetPasswordPage() {
  const { token = "" } = useParams();
  const navigate = useNavigate();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await apiFetch("/api/auth/reset-password", {
        method: "POST",
        body: JSON.stringify({ token, newPassword: password }),
      });
      navigate("/login", { replace: true });
    } catch (err) {
      setError(userMessage(err, "Could not reset password."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="verk-scroll-thin flex h-full min-h-0 flex-1 flex-col items-center overflow-y-auto bg-background px-6 py-16">
      <div className="my-auto w-full max-w-[360px] rounded-xl border border-separator bg-surface p-6">
        <h1 className="text-[20px] font-semibold text-foreground">Choose a new password</h1>
        {error && (
          <div
            className="mt-4 rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-[12px] text-danger-soft-foreground"
            role="alert"
          >
            {error}
          </div>
        )}
        <form className="mt-5 space-y-4" onSubmit={onSubmit}>
          <div>
            <label className="block text-[12px] font-medium text-foreground" htmlFor="new-password">
              New password
            </label>
            <input
              className="mt-1 h-9 w-full rounded-md border border-separator bg-field-background px-3 text-[14px] text-foreground focus:border-accent focus:outline-none"
              id="new-password"
              minLength={8}
              onChange={(e) => setPassword(e.target.value)}
              required
              type="password"
              value={password}
            />
          </div>
          <Button className="w-full" disabled={busy} type="submit" variant="primary">
            {busy ? "Updating…" : "Update password"}
          </Button>
        </form>
      </div>
    </main>
  );
}

export function InviteAcceptPage({ scope }: { scope: "team" | "workspace" }) {
  const { token = "" } = useParams();
  const navigate = useNavigate();
  const [status, setStatus] = useState<"idle" | "busy" | "done" | "error">("idle");
  const [message, setMessage] = useState<string | null>(null);

  const accept = async () => {
    setStatus("busy");
    setMessage(null);
    try {
      const endpoint =
        scope === "workspace"
          ? `/api/workspace-invites/${encodeURIComponent(token)}/accept`
          : `/api/invites/${encodeURIComponent(token)}/accept`;
      const result = await apiFetch<{ workspaceId?: string }>(endpoint, { method: "POST" });
      setStatus("done");
      if (scope === "workspace" && result.workspaceId) {
        navigate("/w/" + encodeURIComponent(result.workspaceId) + "/directory", { replace: true });
        return;
      }
      const me = await apiFetch<{ teams: Team[] }>("/api/auth/me");
      if (me.teams[0]) {
        navigate(`/t/${me.teams[0].slug}/issues`, { replace: true });
      } else {
        navigate("/onboarding", { replace: true });
      }
    } catch (err) {
      setStatus("error");
      setMessage(userMessage(err, "Could not accept invitation. Sign in first and try again."));
    }
  };

  return (
    <main className="verk-scroll-thin flex h-full min-h-0 flex-1 flex-col items-center overflow-y-auto bg-background px-6 py-16">
      <div className="my-auto w-full max-w-[380px] rounded-xl border border-separator bg-surface p-6">
        <h1 className="text-[20px] font-semibold text-foreground">
          Accept {scope === "workspace" ? "workspace" : "team"} invitation
        </h1>
        <p className="mt-2 text-[13px] text-muted">
          Join the invited {scope} with your authenticated Verk account.
        </p>
        {message && (
          <div
            className="mt-4 rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-[12px] text-danger-soft-foreground"
            role="alert"
          >
            {message}
          </div>
        )}
        <div className="mt-5 flex items-center gap-2">
          <Button disabled={status === "busy"} onClick={() => void accept()} variant="primary">
            {status === "busy" ? "Joining…" : "Accept invitation"}
          </Button>
          <Link
            className="text-[12px] text-muted hover:text-foreground"
            to="/login"
            state={{ returnTo: location.pathname }}
          >
            Sign in first
          </Link>
        </div>
      </div>
    </main>
  );
}

export function PublicAskPage() {
  const { token = "" } = useParams();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [requesterEmail, setRequesterEmail] = useState("");
  const [retryAt, setRetryAt] = useState(0);
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (!retryAt) return;
    const update = () => {
      const left = Math.max(0, Math.ceil((retryAt - Date.now()) / 1000));
      setSeconds(left);
      if (!left) setRetryAt(0);
    };
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [retryAt]);
  const [tracking, setTracking] = useState("");
  const [submittedId, setSubmittedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const infoQuery = useQuery({
    queryKey: ["public-ask", token],
    queryFn: () =>
      apiFetch<{ teamName?: string; heading?: string }>(`/api/ask/${encodeURIComponent(token)}`),
  });

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || seconds > 0 || !infoQuery.isSuccess) return;
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch<{
        issueId?: string;
        number?: number;
        approvalStatus?: string;
        requestId?: string;
        statusToken?: string;
      }>(`/api/ask/${encodeURIComponent(token)}`, {
        method: "POST",
        body: JSON.stringify({
          title: title.trim(),
          description: description.trim(),
          email: requesterEmail.trim() || undefined,
        }),
      });
      if (res.approvalStatus !== "pending" && (!res.issueId || !Number.isInteger(res.number))) {
        throw new Error("The server did not confirm the request.");
      }
      setSubmittedId(res.approvalStatus === "pending" ? "Awaiting team approval" : "#" + res.number);
      if (res.requestId && res.statusToken)
        setTracking(
          "/request-status#" +
            encodeURIComponent(res.requestId) +
            "." +
            encodeURIComponent(res.statusToken),
        );
    } catch (err) {
      if (err instanceof VerkApiError && err.status === 429) {
        setRetryAt(Date.now() + 1000 * (err.retryAfterSeconds ?? 60));
      } else if (err instanceof VerkApiError && [403, 404].includes(err.status)) {
        setError("This form has been closed. Ask the team for a new link.");
      } else setError(userMessage(err, "Could not submit request."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="verk-scroll-thin flex h-full min-h-0 flex-1 flex-col items-center overflow-y-auto bg-background px-6 py-16">
      <div className="my-auto w-full max-w-[480px] rounded-xl border border-separator bg-surface p-6">
        <h1 className="text-[20px] font-semibold text-foreground">
          {infoQuery.data?.heading ||
            `Submit a request${infoQuery.data?.teamName ? ` · ${infoQuery.data.teamName}` : ""}`}
        </h1>
        {error && (
          <div
            className="mt-4 rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-[12px] text-danger-soft-foreground"
            role="alert"
          >
            {error}
          </div>
        )}
        {infoQuery.isError ? (
          <p className="mt-4 text-muted" role="alert">
            {infoQuery.error instanceof VerkApiError && [403, 404].includes(infoQuery.error.status)
              ? "This form is no longer available. Ask the team for a new link."
              : userMessage(infoQuery.error)}
          </p>
        ) : submittedId ? (
          <div className="mt-5 rounded-lg border border-separator bg-background p-4 text-[13px] text-foreground">
            Request received: <span className="font-mono font-semibold">{submittedId}</span>
            {tracking && (
              <p className="mt-3">
                <Link to={tracking} className="text-accent underline">
                  Track your request and reply
                </Link>
                . Save this private link. Anyone with it can read and reply to the conversation.
              </p>
            )}
          </div>
        ) : (
          <form className="mt-5 space-y-4" onSubmit={onSubmit}>
            <div>
              <label className="block text-[12px] font-medium text-foreground" htmlFor="ask-title">
                Summary
              </label>
              <input
                className="mt-1 h-9 w-full rounded-md border border-separator bg-field-background px-3 text-[14px] text-foreground focus:border-accent focus:outline-none"
                id="ask-title"
                onChange={(e) => setTitle(e.target.value)}
                required
                value={title}
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium text-foreground" htmlFor="ask-desc">
                Details
              </label>
              <textarea
                className="mt-1 min-h-[110px] w-full rounded-md border border-separator bg-field-background p-3 text-[13px] text-foreground focus:border-accent focus:outline-none"
                id="ask-desc"
                onChange={(e) => setDescription(e.target.value)}
                value={description}
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium text-foreground" htmlFor="ask-email">
                Your email (optional, verify from your private tracking link)
              </label>
              <input
                className="mt-1 h-9 w-full rounded-md border border-separator bg-field-background px-3 text-[14px] text-foreground focus:border-accent focus:outline-none"
                id="ask-email"
                onChange={(e) => setRequesterEmail(e.target.value)}
                type="email"
                value={requesterEmail}
              />
            </div>
            {seconds > 0 && (
              <p className="text-xs text-muted" role="status">
                Too many requests. Your draft is still here. Try again in {seconds} seconds.
              </p>
            )}
            <Button disabled={busy || seconds > 0 || !infoQuery.isSuccess} type="submit" variant="primary">
              {busy ? "Submitting…" : "Submit request"}
            </Button>
          </form>
        )}
      </div>
    </main>
  );
}

export function CustomerProgressPage() {
  const [token, setToken] = useState("");
  const [result, setResult] = useState<{
    id: string;
    body: string;
    status: string;
    issueStatus?: string | null;
    projectStatus?: string | null;updatesEnabled:boolean;updates:{body:string;createdAt:string;status:string}[];
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [busy,setBusy]=useState(false);
  const onLookup = async (e?: FormEvent,updatesEnabled?:boolean) => {
    e?.preventDefault();setBusy(true);
    setError(null);
    setResult(null);
    try {
      const data = await apiFetch<{
        id: string;
        body: string;
        status: string;
        issueStatus?: string | null;
        projectStatus?: string | null;updatesEnabled:boolean;updates:{body:string;createdAt:string;status:string}[];
      }>("/api/customer-progress", {
        method: "POST",
        body: JSON.stringify({ token: token.trim(),updatesEnabled }),
      });
      setResult(data);
    } catch (err) {
      setError(userMessage(err, "Progress token not found or expired."));
    }finally{setBusy(false)}
  };

  return (
    <main className="verk-scroll-thin flex h-full min-h-0 flex-1 flex-col items-center overflow-y-auto bg-background px-6 py-16">
      <div className="my-auto w-full max-w-[460px] rounded-xl border border-separator bg-surface p-6">
        <h1 className="text-[20px] font-semibold text-foreground">Customer request progress</h1>
        <form className="mt-4 flex gap-2" onSubmit={onLookup}>
          <input
            aria-label="Progress token"
            className="h-9 flex-1 rounded-md border border-separator bg-field-background px-3 text-[13px] text-foreground focus:border-accent focus:outline-none"
            disabled={busy} type="password" autoComplete="off" onChange={(e) => {setToken(e.target.value);setResult(null)}}
            placeholder="Paste progress token"
            required
            value={token}
          />
          <Button disabled={busy} type="submit" variant="primary">
            Check
          </Button>
        </form>
        {error && (
          <div className="mt-3 text-[12px] text-danger" role="alert">
            {error}
          </div>
        )}
        {result && (
          <div className="mt-4 space-y-2 rounded-lg border border-separator bg-background p-4 text-[13px]">
            <div className="flex items-center gap-2">
              <Badge tone="accent">{result.status}</Badge>
              {result.issueStatus && <Badge>{result.issueStatus}</Badge>}
              {result.projectStatus && <Badge>{result.projectStatus}</Badge>}
            </div>
            <p className="text-foreground">{result.body}</p>
            <Button size="xs" disabled={busy} onClick={()=>void onLookup(undefined,!result.updatesEnabled)}>{result.updatesEnabled?"Stop new updates":"Allow new updates"}</Button>
            <p className="text-[12px] text-muted">This choice applies to the request. Previously published updates stay visible.</p>
            {result.updates.map((u,i)=><article key={i} className="border-t border-separator pt-2"><time className="text-[12px] text-muted">{new Date(u.createdAt).toLocaleString()}</time><p className="whitespace-pre-wrap break-words">{u.body}</p></article>)}
          </div>
        )}
      </div>
    </main>
  );
}

const MY_ISSUE_TABS = ["assigned", "created", "subscribed", "activity"] as const;
type MyIssuesTab = (typeof MY_ISSUE_TABS)[number];

export function MyIssuesPage() {
  const { team } = useOutletContext<{ team: Team }>();
  const { tab } = useParams();
  const navigate = useNavigate();
  const activeTab: MyIssuesTab = MY_ISSUE_TABS.includes(tab as MyIssuesTab)
    ? (tab as MyIssuesTab)
    : "assigned";

  return (
    <MyIssuesTabPage key={team.id + activeTab} team={team} activeTab={activeTab} navigate={navigate} />
  );
}

type TabSettings = { layout: "list" | "cards"; hidePriority: boolean; compact: boolean; openOnly: boolean; unreadOnly: boolean };
function MyIssuesTabPage({
  team,
  activeTab,
  navigate,
}: {
  team: Team;
  activeTab: MyIssuesTab;
  navigate: ReturnType<typeof useNavigate>;
}) {
  const { user } = useOutletContext<{ user: { id: string } }>();
  const [page, setPage] = useState(0);
  const client = useQueryClient();
  const key = ["tab-settings", user.id, team.workspaceId, activeTab];
  const url = "/api/teams/" + team.id + "/my-issues/" + activeTab + "/settings";
  const settings = useQuery({ queryKey: key, queryFn: () => apiFetch<TabSettings>(url) });
  const save = useMutation({
    mutationFn: (input: TabSettings) =>
      apiFetch<TabSettings>(url, { method: "PUT", body: JSON.stringify(input) }),
    onSuccess: (result) => {
      client.setQueryData(key, result);
      setPage(0);
    },
  });
  const displayed = save.isPending ? save.variables : settings.data;
  const { layout, hidePriority, compact, openOnly, unreadOnly } = displayed ?? {
    layout: "list",
    hidePriority: false,
    compact: false,
    openOnly: false,
    unreadOnly: false,
  };
  const query = useQuery({
    queryKey: ["my-issues", team.id, team.workspaceId, user.id, activeTab, page, openOnly, unreadOnly],
    enabled: settings.isSuccess,
    queryFn: () =>
      apiFetch<{
        more: boolean;
        issues: Array<{
          id: string;
          teamSlug: string;
          identifier: string;
          title: string;
          status: string;
          priority: string;
        }>;
      }>(
        `/api/teams/${team.id}/my-issues?workspace=true&tab=${activeTab}&open=${openOnly}&unread=${unreadOnly}&page=${page}`,
      ),
  });

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        actions={
          <div className="flex items-center gap-1 rounded-md border border-separator bg-surface p-0.5">
            {MY_ISSUE_TABS.map((item) => (
              <button
                className={`rounded-md px-2.5 py-1 text-[12px] font-medium capitalize transition-colors ${
                  activeTab === item
                    ? "bg-accent text-accent-foreground"
                    : "text-muted hover:text-foreground"
                }`}
                aria-pressed={activeTab === item}
                key={item}
                onClick={() => navigate(`/t/${team.slug}/my-issues/${item}`)}
                type="button"
              >
                {item}
              </button>
            ))}
          </div>
        }
        count={query.data?.issues?.length}
        icon={<IconIssues size={15} />}
        title="My Issues"
      />
      <div className="verk-scroll-thin flex-1 overflow-auto p-6">
        <div className="mb-4 flex flex-wrap items-center gap-4 text-xs">
          <label className="flex items-center gap-2">
            Layout
            <select
              value={layout}
              disabled={!settings.data || save.isPending}
              className="rounded-md border border-separator bg-surface px-2 py-1"
              onChange={(e) => {
                if (settings.data) save.mutate({ ...settings.data, layout: e.target.value === "cards" ? "cards" : "list" });
              }}
            >
              <option value="list">List</option>
              <option value="cards">Cards</option>
            </select>
          </label>
          {(
            [
              ["openOnly", "Open only"],
              ["unreadOnly", "Unread only"],
              ["compact", "Compact"],
              ["hidePriority", "Hide priority"],
            ] as const
          ).map(([key, label]) => (
            <label key={key} className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={displayed?.[key] ?? false}
                disabled={save.isPending || !settings.data}
                onChange={(e) => {
                  if (settings.data) save.mutate({ ...settings.data, [key]: e.target.checked });
                }}
              />
              {label}
            </label>
          ))}
          {save.isError && <span role="alert">{userMessage(save.error)}</span>}
        </div>
        {settings.isError ? (
          <LoadError query={settings} />
        ) : query.isError ? (
          <LoadError query={query} />
        ) : query.isPending ? (
          <SkeletonRows count={6} />
        ) : !query.data?.issues?.length ? (
          <EmptyState
            description={`No issues in your ${activeTab} queue yet.`}
            icon={<IconIssues size={18} />}
            title={`No ${activeTab} issues`}
          />
        ) : (
          <div className={layout === "cards" ? "grid gap-3 sm:grid-cols-2 xl:grid-cols-3" : "divide-y divide-separator rounded-lg border border-separator bg-surface"}>
            {query.data.issues.map((issue) => (
              <Link
                className={
                  "flex min-w-0 gap-3 px-4 text-[13px] transition-colors hover:bg-default " +
                  (layout === "cards" ? "flex-col rounded-lg border border-separator bg-surface " : "items-center justify-between ") +
                  (compact ? "py-1" : "py-2.5")
                }
                key={issue.id}
                to={`/t/${issue.teamSlug}/issues?issue=${encodeURIComponent(issue.id)}`}
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span className="font-mono text-[12px] text-muted">{issue.identifier}</span>
                  <span className="truncate font-medium text-foreground">{issue.title}</span>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Badge>{issue.status}</Badge>
                  {!hidePriority && <Badge>{issue.priority}</Badge>}
                </div>
              </Link>
            ))}
          </div>
        )}
        {(page > 0 || query.data?.more) && (
          <div className="mt-3 flex items-center gap-2 text-xs">
            <Button disabled={!page} onClick={() => setPage(page - 1)}>
              Previous
            </Button>
            Page {page + 1}
            <Button disabled={!query.data?.more} onClick={() => setPage(page + 1)}>
              Next
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

export function CanonicalWorkspaceRedirect({ target }: { target: string }) {
  const { identifier, teamKey, workspaceSlug, "*": tail } = useParams();
  const { pathname, search, hash } = useLocation();
  const navigate = useNavigate();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setFailed(false);
    void workspaceLink({ target, workspaceSlug, identifier, teamKey, tail, search, hash }, signal)
      .then((path) => {
        if (signal.aborted) return;
        if (path) navigate(path, { replace: true });
        else setFailed(true);
      })
      .catch((error) => {
        if (signal.aborted) return;
        if (error instanceof VerkApiError && error.status === 401) {
          navigate("/login", { replace: true, state: { returnTo: pathname + search + hash } });
        } else setFailed(true);
      });
    return () => controller.abort();
  }, [identifier, navigate, target, teamKey, workspaceSlug, tail, pathname, search, hash]);

  return (
    <main className="flex h-full flex-col items-center justify-center gap-3 bg-background text-sm text-muted">
      {failed ? (
        <>
          <h1 className="font-semibold text-foreground">This link is unavailable</h1>
          <p>Check the address and your workspace access.</p>
          <Link className="text-accent underline" to="/t">
            Open Verk
          </Link>
        </>
      ) : (
        "Opening Verk..."
      )}
    </main>
  );
}
