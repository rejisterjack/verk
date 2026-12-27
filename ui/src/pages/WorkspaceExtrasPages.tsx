import { type FormEvent, useEffect, useState } from "react";
import { workspaceLink } from "../lib/workspaceLinks";
import { Link, useLocation, useNavigate, useOutletContext, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { apiFetch, type Team, userMessage, VerkApiError } from "../lib/api";
import { IconIssues } from "../components/Icons";
import { Badge, Button, EmptyState, PageHeader, SkeletonRows } from "../components/UI";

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
              If mail delivery is configured and <span className="font-medium">{email}</span> has
              an account, check your email. Open the link on this device within one hour.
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
      const result = await apiFetch<{workspaceId?: string}>(endpoint, { method: "POST" });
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
          <Link className="text-[12px] text-muted hover:text-foreground" to="/login" state={{returnTo: location.pathname}}>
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
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch<{ issueId: string; number: number }>(
        `/api/ask/${encodeURIComponent(token)}`,
        {
          method: "POST",
          body: JSON.stringify({
            title: title.trim(),
            description: description.trim(),
            email: requesterEmail.trim() || undefined,
          }),
        },
      );
      if (!res.issueId || !Number.isInteger(res.number)) {
        throw new Error("The server did not confirm the request.");
      }
      setSubmittedId("#" + res.number);
    } catch (err) {
      setError(userMessage(err, "Could not submit request."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="verk-scroll-thin flex h-full min-h-0 flex-1 flex-col items-center overflow-y-auto bg-background px-6 py-16">
      <div className="my-auto w-full max-w-[480px] rounded-xl border border-separator bg-surface p-6">
        <h1 className="text-[20px] font-semibold text-foreground">
          {infoQuery.data?.heading || `Submit a request${infoQuery.data?.teamName ? ` · ${infoQuery.data.teamName}` : ""}`}
        </h1>
        {error && (
          <div
            className="mt-4 rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-[12px] text-danger-soft-foreground"
            role="alert"
          >
            {error}
          </div>
        )}
        {submittedId ? (
          <div className="mt-5 rounded-lg border border-separator bg-background p-4 text-[13px] text-foreground">
            Request received: <span className="font-mono font-semibold">{submittedId}</span>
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
                Your email (optional)
              </label>
              <input
                className="mt-1 h-9 w-full rounded-md border border-separator bg-field-background px-3 text-[14px] text-foreground focus:border-accent focus:outline-none"
                id="ask-email"
                onChange={(e) => setRequesterEmail(e.target.value)}
                type="email"
                value={requesterEmail}
              />
            </div>
            <Button disabled={busy} type="submit" variant="primary">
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
    projectStatus?: string | null;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const onLookup = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setResult(null);
    try {
      const data = await apiFetch<{
        id: string;
        body: string;
        status: string;
        issueStatus?: string | null;
        projectStatus?: string | null;
      }>("/api/customer-progress", {
        method: "POST",
        body: JSON.stringify({ token: token.trim() }),
      });
      setResult(data);
    } catch (err) {
      setError(userMessage(err, "Progress token not found or expired."));
    }
  };

  return (
    <main className="verk-scroll-thin flex h-full min-h-0 flex-1 flex-col items-center overflow-y-auto bg-background px-6 py-16">
      <div className="my-auto w-full max-w-[460px] rounded-xl border border-separator bg-surface p-6">
        <h1 className="text-[20px] font-semibold text-foreground">Customer request progress</h1>
        <form className="mt-4 flex gap-2" onSubmit={onLookup}>
          <input
            aria-label="Progress token"
            className="h-9 flex-1 rounded-md border border-separator bg-field-background px-3 text-[13px] text-foreground focus:border-accent focus:outline-none"
            onChange={(e) => setToken(e.target.value)}
            placeholder="Paste progress token"
            required
            value={token}
          />
          <Button type="submit" variant="primary">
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

  const query = useQuery({
    queryKey: ["my-issues", team.id, activeTab],
    queryFn: () =>
      apiFetch<{
        issues: Array<{
          id: string;
          identifier: string;
          title: string;
          status: string;
          priority: string;
        }>;
      }>(`/api/teams/${team.id}/my-issues?tab=${activeTab}`),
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
        {query.isLoading ? (
          <SkeletonRows count={6} />
        ) : !query.data?.issues?.length ? (
          <EmptyState
            description={`No issues in your ${activeTab} queue yet.`}
            icon={<IconIssues size={18} />}
            title={`No ${activeTab} issues`}
          />
        ) : (
          <div className="divide-y divide-separator rounded-lg border border-separator bg-surface">
            {query.data.issues.map((issue) => (
              <Link
                className="flex items-center justify-between gap-3 px-4 py-2.5 text-[13px] transition-colors hover:bg-default"
                key={issue.id}
                to={`/t/${team.slug}/issues?issue=${encodeURIComponent(issue.id)}`}
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span className="font-mono text-[12px] text-muted">{issue.identifier}</span>
                  <span className="truncate font-medium text-foreground">{issue.title}</span>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Badge>{issue.status}</Badge>
                  <Badge>{issue.priority}</Badge>
                </div>
              </Link>
            ))}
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
      .then(path => {
        if (signal.aborted) return;
        if (path) navigate(path, { replace: true });
        else setFailed(true);
      })
      .catch(error => {
        if (signal.aborted) return;
        if (error instanceof VerkApiError && error.status === 401) {
          navigate("/login", { replace: true, state: { returnTo: pathname + search + hash } });
        } else setFailed(true);
      });
    return () => controller.abort();
  }, [identifier, navigate, target, teamKey, workspaceSlug, tail, pathname, search, hash]);

  return (
    <main className="flex h-full flex-col items-center justify-center gap-3 bg-background text-sm text-muted">
      {failed ? <>
        <h1 className="font-semibold text-foreground">This link is unavailable</h1>
        <p>Check the address and your workspace access.</p>
        <Link className="text-accent underline" to="/t">Open Verk</Link>
      </> : "Opening Verk..."}
    </main>
  );
}
