import {
  browserPasskey,
  respondToHandoff,
  signInWithPasskey,
  supportsPasskeys,
  localBrowserUrl,
} from "../lib/passkeys";
import { userMessage, VerkApiError } from "../lib/api";
import { type FormEvent, type ReactNode, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { apiFetch, type Team } from "../lib/api";
import { useAppearance } from "../lib/appearance";
import { GitHubIntegrationPanel, type GitHubStatusResponse } from "../components/GitHubIntegrationPanel";
import { IconEye, IconEyeOff, IconMoon, IconSun } from "../components/Icons";
import { Button } from "../components/UI";
import { disconnect, launchingWindow } from "../components/CloudGate";

function AuthShell({ children, wide = false }: { children: ReactNode; wide?: boolean }) {
  const { isDark, toggleTheme } = useAppearance();

  return (
    <main className="auth-page verk-scroll-thin relative flex h-full min-h-0 flex-1 flex-col items-center overflow-y-auto px-6 py-16">
      <div
        aria-hidden="true"
        className="auth-lines pointer-events-none absolute inset-0 overflow-hidden text-accent"
      >
        <svg
          viewBox="0 0 1440 900"
          preserveAspectRatio="none"
          className="h-full w-full"
          fill="none"
          stroke="currentColor"
        >
          {Array.from({ length: 26 }, (_, n) => (
            <path
              key={n}
              d={`M-50 ${320 + n * 16} C200 ${260 + n * 19} 60 ${920 - n * 4} 620 ${960 + n * 5} M870 ${-120 + n * 5} C1270 ${-50 + n * 4} 1160 ${490 + n * 9} 1500 ${300 + n * 18}`}
            />
          ))}
        </svg>
      </div>
      {/* Quiet Theme Switcher */}
      <button
        aria-label={isDark ? "Switch to light theme" : "Switch to dark theme"}
        className="fixed top-[calc(var(--titlebar-h)+1rem)] right-4 z-20 inline-flex h-8 w-8 items-center justify-center rounded-md border border-separator bg-overlay/90 text-muted shadow-card backdrop-blur-xs transition-colors hover:bg-default hover:text-foreground"
        onClick={toggleTheme}
        title={isDark ? "Switch to light theme" : "Switch to dark theme"}
        type="button"
      >
        {isDark ? <IconSun size={15} /> : <IconMoon size={15} />}
      </button>

      <div
        className={`auth-form animate-verk-rise relative my-auto w-full ${wide ? "max-w-sm" : "max-w-[340px]"}`}
      >
        <img alt="" className="mx-auto mb-5 size-11 rounded-xl shadow-popover" src="/icon.svg" />
        {children}
      </div>
    </main>
  );
}

function PasswordInput({
  id,
  value,
  onChange,
  minLength,
  required,
}: {
  id: string;
  value: string;
  onChange: (val: string) => void;
  minLength?: number;
  required?: boolean;
}) {
  const [visible, setVisible] = useState(false);

  return (
    <div className="relative mt-1">
      <input
        id={id}
        className="h-9 w-full rounded-md border border-separator bg-field-background pr-9 pl-3 text-[14px] text-foreground transition-colors placeholder:text-muted focus:border-accent focus:outline-none"
        autoComplete={minLength ? "new-password" : "current-password"}
        minLength={minLength}
        onChange={(e) => onChange(e.target.value)}
        required={required}
        type={visible ? "text" : "password"}
        value={value}
      />
      <button
        aria-label={visible ? "Hide password" : "Show password"}
        className="absolute top-1/2 right-1 flex size-8 -translate-y-1/2 items-center justify-center rounded-md text-muted hover:text-foreground"
        onClick={() => setVisible((v) => !v)}
        type="button"
      >
        {visible ? <IconEyeOff size={14} /> : <IconEye size={14} />}
      </button>
    </div>
  );
}

export function PasskeyBrowser() {
  const [partial] = useState(() => window.location.hash.slice(1));
  const [state, update] = useState<"ready" | "busy" | "done" | "error">("ready");
  return (
    <AuthShell>
      <h1 className="text-xl font-semibold">Continue with a passkey</h1>
      {state === "done" ? (
        <p role="status">Return to Verk to finish. You can close this window.</p>
      ) : !supportsPasskeys() || !/^[a-f0-9]{58}$/.test(partial) || state === "error" ? (
        <p role="alert">
          This request is unavailable or expired. Start again in Verk or use your password.
        </p>
      ) : (
        <form
          className="mt-4 space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            const code = String(new FormData(e.currentTarget).get("code")).trim().toLowerCase();
            update("busy");
            try {
              await respondToHandoff(partial + code);
              update("done");
            } catch {
              update("error");
            }
          }}
        >
          <p>
            Only continue if you started this request in Verk on this device. Never use a code sent by
            someone else.
          </p>
          <label className="block">
            Pairing code from Verk
            <input
              required
              autoComplete="off"
              className="mt-1 w-full rounded-md border border-separator bg-background p-2 font-mono"
              maxLength={6}
              pattern="[0-9a-fA-F]{6}"
              name="code"
            />
          </label>
          <Button type="submit" variant="primary" loading={state === "busy"}>
            Continue
          </Button>
        </form>
      )}
    </AuthShell>
  );
}

export function LoginPage() {
  const [pairing, setPairing] = useState("");
  const locationState = useLocation().state as { identifier?: unknown; returnTo?: unknown } | null;
  const identifier = locationState?.identifier;
  const returnTo =
    typeof locationState?.returnTo === "string" &&
    locationState.returnTo.startsWith("/") &&
    !locationState.returnTo.startsWith("//") &&
    !locationState.returnTo.includes("\\") &&
    !/\s/.test(locationState.returnTo)
      ? locationState.returnTo
      : null;
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [needsCode, setNeedsCode] = useState(false);
  const [totpCode, setTotpCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await apiFetch("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({
          email,
          password,
          totpCode: totpCode.trim() || undefined,
        }),
      });
      await qc.invalidateQueries({ queryKey: ["me"] });
      const me = await apiFetch<{ teams: Team[]; workspaces: { id: string }[] }>("/api/auth/me");
      if (returnTo) {
        navigate(returnTo, { replace: true });
      } else if (typeof identifier === "string" && /^[a-z0-9_]+-[1-9]\d*$/i.test(identifier)) {
        navigate(`/resolve/issue/${identifier}`, { replace: true });
      } else if (me.teams[0]) {
        navigate(`/t/${me.teams[0].slug}/today`);
      } else {
        navigate(me.workspaces[0] ? "/w/" + me.workspaces[0].id + "/directory" : "/onboarding");
      }
    } catch (err) {
      if (err instanceof VerkApiError && err.needsCode) {
        setNeedsCode(true);
      } else {
        setError(userMessage(err, "Couldn’t sign in. Try again."));
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell>
      <h1 className="text-center text-[24px] font-semibold tracking-tight">Sign in to Verk</h1>

      {error && (
        <div
          className="mt-4 rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-[12px] font-medium text-danger-soft-foreground"
          role="alert"
        >
          {error}
        </div>
      )}

      <form className="mt-7 space-y-4" onSubmit={onSubmit}>
        <div>
          <label className="block text-[12px] font-medium text-foreground" htmlFor="email">
            Email
          </label>
          <input
            id="email"
            className="mt-1 h-9 w-full rounded-md border border-separator bg-field-background px-3 text-[14px] text-foreground transition-colors placeholder:text-muted focus:border-accent focus:outline-none"
            onChange={(e) => {
              setEmail(e.target.value);
              setNeedsCode(false);
              setTotpCode("");
            }}
            required
            autoComplete="email"
            placeholder="you@example.com"
            type="email"
            value={email}
          />
        </div>
        <div>
          <label className="block text-[12px] font-medium text-foreground" htmlFor="password">
            Password
          </label>
          <PasswordInput id="password" onChange={setPassword} required value={password} />
        </div>
        {needsCode && (
          <div>
            <label className="block text-[12px] font-medium text-foreground" htmlFor="totp">
              Authenticator code
            </label>
            <input
              id="totp"
              className="mt-1 h-9 w-full rounded-md border border-separator bg-field-background px-3 font-mono text-[14px] text-foreground placeholder:text-muted focus:border-accent focus:outline-none"
              onChange={(e) => setTotpCode(e.target.value)}
              placeholder="6-digit code"
              autoComplete="one-time-code"
              inputMode="numeric"
              pattern="[0-9]{6}"
              required
              autoFocus
              value={totpCode}
            />
          </div>
        )}
        <Button className="h-9 w-full text-[13px]" loading={busy} size="md" type="submit" variant="primary">
          {busy ? "Signing in…" : "Sign in"}
        </Button>
      </form>

      {pairing && (
        <p role="status" className="my-3 text-center">
          Enter <strong className="font-mono">{pairing}</strong> in the browser on this device. The code
          expires in two minutes.
        </p>
      )}
      {(supportsPasskeys() || location.hostname !== "localhost") && (
        <Button
          className="mt-2.5 h-9 w-full text-[13px]"
          disabled={busy}
          onClick={async () => {
            setError(null);
            setBusy(true);
            try {
              if (!email.trim()) {
                setError("Enter your email to use a passkey.");
                return;
              }
              if (supportsPasskeys()) await signInWithPasskey(email.trim());
              else await browserPasskey("login", email.trim(), setPairing);
              await qc.invalidateQueries({ queryKey: ["me"] });
              const me = await apiFetch<{ teams: Team[]; workspaces: { id: string }[] }>("/api/auth/me");
              if (returnTo) navigate(returnTo, { replace: true });
              else if (me.teams[0]) navigate(`/t/${me.teams[0].slug}/today`);
              else navigate(me.workspaces[0] ? "/w/" + me.workspaces[0].id + "/directory" : "/onboarding");
            } catch (err) {
              setError(
                err instanceof DOMException && err.name === "NotAllowedError"
                  ? "Passkey sign-in was cancelled. You can still use your password."
                  : "Could not sign in with a passkey. Check your email or use your password.",
              );
            } finally {
              setBusy(false);
            }
          }}
          size="md"
          type="button"
          variant="secondary"
        >
          {supportsPasskeys() ? "Sign in with passkey" : "Use a passkey in your browser"}
        </Button>
      )}
      {!supportsPasskeys() && (
        <p className="mt-3 text-center text-[12px] text-muted">
          To sign in with a passkey,{" "}
          <a className="text-accent underline" href={localBrowserUrl("/login" + location.search)}>
            open Verk in a supported browser
          </a>
          .
        </p>
      )}

      <div className="mt-5 flex items-center justify-between text-[12px] text-muted">
        <Link className="hover:text-foreground hover:underline" to="/forgot">
          Forgot password?
        </Link>
        <span>
          New to Verk?{" "}
          <Link className="font-medium text-accent hover:underline" to="/register">
            Create account
          </Link>
        </span>
      </div>
    </AuthShell>
  );
}

export function RegisterPage() {
  const navigate = useNavigate();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await apiFetch("/api/auth/register", {
        method: "POST",
        body: JSON.stringify({ name, email, password }),
      });
      navigate("/onboarding");
    } catch (err) {
      setError(userMessage(err, "Registration failed"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell>
      <h1 className="text-center text-[24px] font-semibold tracking-tight">Create your account</h1>

      {error && (
        <div
          className="mt-4 rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-[12px] font-medium text-danger-soft-foreground"
          role="alert"
        >
          {error}
        </div>
      )}

      <form className="mt-7 space-y-4" onSubmit={onSubmit}>
        <div>
          <label className="block text-[12px] font-medium text-foreground" htmlFor="name">
            Name
          </label>
          <input
            autoComplete="name"
            id="name"
            className="mt-1 h-9 w-full rounded-md border border-separator bg-field-background px-3 text-[14px] text-foreground placeholder:text-muted focus:border-accent focus:outline-none"
            onChange={(e) => setName(e.target.value)}
            required
            value={name}
          />
        </div>
        <div>
          <label className="block text-[12px] font-medium text-foreground" htmlFor="reg-email">
            Email
          </label>
          <input
            id="reg-email"
            className="mt-1 h-9 w-full rounded-md border border-separator bg-field-background px-3 text-[14px] text-foreground placeholder:text-muted focus:border-accent focus:outline-none"
            onChange={(e) => setEmail(e.target.value)}
            required
            autoComplete="email"
            placeholder="you@example.com"
            type="email"
            value={email}
          />
        </div>
        <div>
          <label className="block text-[12px] font-medium text-foreground" htmlFor="reg-pw">
            Password (at least 8 characters)
          </label>
          <PasswordInput id="reg-pw" minLength={8} onChange={setPassword} required value={password} />
        </div>
        <Button className="h-9 w-full text-[13px]" loading={busy} size="md" type="submit" variant="primary">
          {busy ? "Creating…" : "Create account"}
        </Button>
      </form>

      <p className="mt-5 text-center text-[12px] text-muted">
        Already have an account?{" "}
        <Link className="font-medium text-accent hover:underline" to="/login">
          Sign in
        </Link>
      </p>
    </AuthShell>
  );
}

export function OnboardingPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [key, setKey] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [createdTeam, setCreatedTeam] = useState<Team | null>(null);

  const openTeam = (team: Team) => {
    // WorkspaceHome may have cached an empty team list before onboarding.
    // Layout must wait for fresh membership before deciding to redirect.
    qc.removeQueries({ queryKey: ["me"], exact: true });
    const section = "__TAURI_INTERNALS__" in window ? "today" : "issues";
    navigate(`/t/${team.slug}/${section}`, { replace: true });
  };

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await apiFetch<{ team: Team }>("/api/teams", {
        method: "POST",
        body: JSON.stringify({
          name,
          slug: slug.trim() || undefined,
          key: key.trim() || undefined,
        }),
      });
      // Offer optional post-setup GitHub connection only when a GitHub App registration is configured.
      try {
        const gh = await apiFetch<GitHubStatusResponse>(
          `/api/workspaces/${encodeURIComponent(res.team.workspaceId)}/integrations/github`,
        );
        if (gh.configured && (!gh.connection || gh.connection.state === "disconnected")) {
          setCreatedTeam(res.team);
          return;
        }
      } catch {
        // Never block workspace onboarding for a GitHub check failure.
      }
      openTeam(res.team);
    } catch (err) {
      setError(userMessage(err, "Failed to create team"));
    } finally {
      setBusy(false);
    }
  };

  if (createdTeam) {
    return (
      <AuthShell wide>
        <h1 className="text-center text-[22px] font-semibold tracking-tight">
          Connect GitHub (optional)
        </h1>
        <p className="mt-2 mb-5 text-center text-[13px] text-muted">
          Your team <strong>{createdTeam.name}</strong> is ready. Connect GitHub now to see pull
          requests and checks on issues, or skip and connect anytime in Settings.
        </p>
        <GitHubIntegrationPanel
          team={createdTeam}
          compactOnboarding
          onSkipOnboarding={() => openTeam(createdTeam)}
          onFinishOnboarding={() => openTeam(createdTeam)}
        />
      </AuthShell>
    );
  }

  return (
    <AuthShell wide>
      <h1 className="text-center text-[24px] font-semibold tracking-tight">Create your first team</h1>
      <p className="mt-2 text-center text-muted">Your team is where you’ll organize issues and projects.</p>

      {error && (
        <div
          className="mt-4 rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-[12px] font-medium text-danger-soft-foreground"
          role="alert"
        >
          {error}
        </div>
      )}

      <form className="mt-7 space-y-4" onSubmit={onSubmit}>
        <div>
          <label className="block text-[12px] font-medium text-foreground" htmlFor="team-name">
            Team name
          </label>
          <input
            id="team-name"
            className="mt-1 h-9 w-full rounded-md border border-separator bg-field-background px-3 text-[14px] text-foreground placeholder:text-muted focus:border-accent focus:outline-none"
            onChange={(e) => setName(e.target.value)}
            placeholder="Acme Engineering"
            required
            value={name}
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-[12px] font-medium text-foreground" htmlFor="team-slug">
              Team URL
            </label>
            <input
              id="team-slug"
              className="mt-1 h-9 w-full rounded-md border border-separator bg-field-background px-3 font-mono text-[13px] text-foreground placeholder:text-muted focus:border-accent focus:outline-none"
              onChange={(e) => setSlug(e.target.value)}
              placeholder={
                name
                  .toLowerCase()
                  .replace(/[^a-z0-9]+/g, "-")
                  .replace(/^-|-$/g, "") || "team"
              }
              value={slug}
            />
          </div>
          <div>
            <label className="block text-[12px] font-medium text-foreground" htmlFor="team-key">
              Issue prefix
            </label>
            <input
              id="team-key"
              className="mt-1 h-9 w-full rounded-md border border-separator bg-field-background px-3 font-mono text-[13px] uppercase text-foreground placeholder:text-muted focus:border-accent focus:outline-none"
              maxLength={10}
              onChange={(e) => setKey(e.target.value)}
              placeholder={
                name
                  .toUpperCase()
                  .replace(/[^A-Z0-9]/g, "")
                  .slice(0, 3) || "VRK"
              }
              value={key}
            />
          </div>
        </div>
        <p className="text-[12px] text-muted">Leave these blank to use the suggestions.</p>
        <Button className="h-9 w-full text-[13px]" loading={busy} size="md" type="submit" variant="primary">
          Create team
        </Button>
        {launchingWindow && <Button className="w-full" disabled={busy} onClick={() => {
          if (window.confirm("Discard this form and sign out to choose a different workspace?")) {
            void disconnect("choose").catch(() => setError("Could not switch workspaces. Try signing in again."));
          }
        }}>Switch workspace…</Button>}
      </form>
    </AuthShell>
  );
}
