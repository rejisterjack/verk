import { type FormEvent, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { apiFetch, type Team } from "../lib/api";

export function LoginPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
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
      const me = await apiFetch<{ teams: Team[] }>("/api/auth/me");
      if (me.teams[0]) {
        navigate(`/t/${me.teams[0].slug}/issues`);
      } else {
        navigate("/onboarding");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign in failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-6">
      <div className="w-full max-w-sm rounded-xl border border-separator bg-overlay p-6 shadow-md">
        <div className="flex items-center gap-2.5">
          <img alt="Verk" className="h-8 w-8 rounded-lg" src="/icon.svg" />
          <div>
            <h1 className="text-lg font-semibold leading-tight text-foreground">
              Sign in to Verk
            </h1>
            <p className="text-xs text-muted">
              Local-first issue tracker · Rust + SQLite
            </p>
          </div>
        </div>

        {error && (
          <div className="mt-4 rounded-md border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger">
            {error}
          </div>
        )}

        <form className="mt-4 space-y-3" onSubmit={onSubmit}>
          <div>
            <label className="block text-xs font-medium text-foreground" htmlFor="email">
              Email
            </label>
            <input
              id="email"
              className="mt-1 w-full rounded-md border border-separator bg-background px-3 py-1.5 text-sm text-foreground focus:border-accent focus:outline-none"
              onChange={(e) => setEmail(e.target.value)}
              required
              type="email"
              value={email}
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-foreground" htmlFor="password">
              Password
            </label>
            <input
              id="password"
              className="mt-1 w-full rounded-md border border-separator bg-background px-3 py-1.5 text-sm text-foreground focus:border-accent focus:outline-none"
              onChange={(e) => setPassword(e.target.value)}
              required
              type="password"
              value={password}
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-muted" htmlFor="totp">
              2FA code (if enabled)
            </label>
            <input
              id="totp"
              className="mt-1 w-full rounded-md border border-separator bg-background px-3 py-1.5 font-mono text-sm text-foreground focus:border-accent focus:outline-none"
              onChange={(e) => setTotpCode(e.target.value)}
              placeholder="Optional 6-digit code"
              value={totpCode}
            />
          </div>
          <button
            className="w-full rounded-md bg-accent px-3 py-2 text-sm font-medium text-accent-foreground hover:opacity-90 disabled:opacity-50"
            disabled={busy}
            type="submit"
          >
            {busy ? "Signing in…" : "Sign in"}
          </button>
        </form>

        <p className="mt-4 text-center text-xs text-muted">
          No account yet?{" "}
          <Link className="font-medium text-accent hover:underline" to="/register">
            Create account
          </Link>
        </p>
      </div>
    </div>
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
      setError(err instanceof Error ? err.message : "Registration failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-6">
      <div className="w-full max-w-sm rounded-xl border border-separator bg-overlay p-6 shadow-md">
        <h1 className="text-lg font-semibold text-foreground">Create your local account</h1>
        <p className="mt-1 text-xs text-muted">
          Your database starts empty and stays on this machine.
        </p>

        {error && (
          <div className="mt-4 rounded-md border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger">
            {error}
          </div>
        )}

        <form className="mt-4 space-y-3" onSubmit={onSubmit}>
          <div>
            <label className="block text-xs font-medium" htmlFor="name">
              Name
            </label>
            <input
              id="name"
              className="mt-1 w-full rounded-md border border-separator bg-background px-3 py-1.5 text-sm focus:border-accent focus:outline-none"
              onChange={(e) => setName(e.target.value)}
              required
              value={name}
            />
          </div>
          <div>
            <label className="block text-xs font-medium" htmlFor="reg-email">
              Email
            </label>
            <input
              id="reg-email"
              className="mt-1 w-full rounded-md border border-separator bg-background px-3 py-1.5 text-sm focus:border-accent focus:outline-none"
              onChange={(e) => setEmail(e.target.value)}
              required
              type="email"
              value={email}
            />
          </div>
          <div>
            <label className="block text-xs font-medium" htmlFor="reg-pw">
              Password (min 8 chars)
            </label>
            <input
              id="reg-pw"
              className="mt-1 w-full rounded-md border border-separator bg-background px-3 py-1.5 text-sm focus:border-accent focus:outline-none"
              minLength={8}
              onChange={(e) => setPassword(e.target.value)}
              required
              type="password"
              value={password}
            />
          </div>
          <button
            className="w-full rounded-md bg-accent px-3 py-2 text-sm font-medium text-accent-foreground hover:opacity-90 disabled:opacity-50"
            disabled={busy}
            type="submit"
          >
            {busy ? "Creating…" : "Create account"}
          </button>
        </form>

        <p className="mt-4 text-center text-xs text-muted">
          Already have an account?{" "}
          <Link className="font-medium text-accent hover:underline" to="/login">
            Sign in
          </Link>
        </p>
      </div>
    </div>
  );
}

export function OnboardingPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [key, setKey] = useState("");
  const [error, setError] = useState<string | null>(null);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const res = await apiFetch<{ team: Team }>("/api/teams", {
        method: "POST",
        body: JSON.stringify({
          name,
          slug: slug.trim() || undefined,
          key: key.trim() || undefined,
        }),
      });
      await qc.invalidateQueries({ queryKey: ["me"] });
      navigate(`/t/${res.team.slug}/issues`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create team");
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-6">
      <div className="w-full max-w-md rounded-xl border border-separator bg-overlay p-6 shadow-md">
        <h1 className="text-lg font-semibold">Create your first team</h1>
        <p className="mt-1 text-xs text-muted">
          Default workflow statuses and project states will be configured automatically.
        </p>
        {error && (
          <div className="mt-4 rounded-md border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger">
            {error}
          </div>
        )}
        <form className="mt-4 space-y-3" onSubmit={onSubmit}>
          <div>
            <label className="block text-xs font-medium" htmlFor="team-name">
              Team name
            </label>
            <input
              id="team-name"
              className="mt-1 w-full rounded-md border border-separator bg-background px-3 py-1.5 text-sm focus:border-accent focus:outline-none"
              onChange={(e) => setName(e.target.value)}
              placeholder="Acme Engineering"
              required
              value={name}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium" htmlFor="team-slug">
                Slug (optional)
              </label>
              <input
                id="team-slug"
                className="mt-1 w-full rounded-md border border-separator bg-background px-3 py-1.5 font-mono text-sm focus:border-accent focus:outline-none"
                onChange={(e) => setSlug(e.target.value)}
                placeholder="acme-engineering"
                value={slug}
              />
            </div>
            <div>
              <label className="block text-xs font-medium" htmlFor="team-key">
                Key (optional)
              </label>
              <input
                id="team-key"
                className="mt-1 w-full rounded-md border border-separator bg-background px-3 py-1.5 font-mono text-sm uppercase focus:border-accent focus:outline-none"
                maxLength={10}
                onChange={(e) => setKey(e.target.value)}
                placeholder="ENG"
                value={key}
              />
            </div>
          </div>
          <button
            className="w-full rounded-md bg-accent px-3 py-2 text-sm font-medium text-accent-foreground hover:opacity-90"
            type="submit"
          >
            Create team
          </button>
        </form>
      </div>
    </div>
  );
}