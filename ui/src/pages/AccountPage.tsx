import { type FormEvent, useState } from "react";
import { useOutletContext } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, type User } from "../lib/api";

export function AccountPage() {
  const { user } = useOutletContext<{ user: User }>();
  const qc = useQueryClient();
  const [name, setName] = useState(user?.name ?? "");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [msg, setMsg] = useState<string | null>(null);

  const sessionsQ = useQuery({
    queryKey: ["sessions"],
    queryFn: () =>
      apiFetch<{ sessions: Array<{ id: string; expiresAt: string }> }>(
        "/api/account/sessions",
      ),
  });

  const saveProfile = async (e: FormEvent) => {
    e.preventDefault();
    await apiFetch("/api/account/profile", {
      method: "PATCH",
      body: JSON.stringify({ name }),
    });
    await qc.invalidateQueries({ queryKey: ["me"] });
    setMsg("Profile updated.");
  };

  const changePw = async (e: FormEvent) => {
    e.preventDefault();
    await apiFetch("/api/auth/password", {
      method: "POST",
      body: JSON.stringify({ currentPassword, newPassword }),
    });
    setCurrentPassword("");
    setNewPassword("");
    setMsg("Password changed.");
  };

  return (
    <div className="max-w-2xl space-y-6 p-6">
      <h1 className="text-base font-semibold">Account & Privacy</h1>
      {msg && <p className="text-xs text-success">{msg}</p>}

      <section className="rounded-xl border border-separator bg-overlay p-4">
        <h2 className="text-sm font-semibold">Profile</h2>
        <form className="mt-3 flex gap-2" onSubmit={saveProfile}>
          <input
            className="flex-1 rounded-md border border-separator bg-background px-3 py-1.5 text-xs"
            onChange={(e) => setName(e.target.value)}
            value={name}
          />
          <button
            className="rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-accent-foreground"
            type="submit"
          >
            Save
          </button>
        </form>
      </section>

      <section className="rounded-xl border border-separator bg-overlay p-4">
        <h2 className="text-sm font-semibold">Change Password</h2>
        <form className="mt-3 space-y-2" onSubmit={changePw}>
          <input
            className="w-full rounded-md border border-separator bg-background px-3 py-1.5 text-xs"
            onChange={(e) => setCurrentPassword(e.target.value)}
            placeholder="Current password"
            required
            type="password"
            value={currentPassword}
          />
          <input
            className="w-full rounded-md border border-separator bg-background px-3 py-1.5 text-xs"
            minLength={8}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder="New password (min 8 chars)"
            required
            type="password"
            value={newPassword}
          />
          <button
            className="rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-accent-foreground"
            type="submit"
          >
            Update Password
          </button>
        </form>
      </section>

      <section className="rounded-xl border border-separator bg-overlay p-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold">Active Sessions & GDPR Export</h2>
          <a
            className="rounded-md border border-separator bg-surface px-2.5 py-1 text-xs hover:bg-default"
            href="/api/account/export"
          >
            Download Personal Data JSON
          </a>
        </div>
        <div className="mt-3 space-y-1.5 font-mono text-xs text-muted">
          {(sessionsQ.data?.sessions ?? []).map((s) => (
            <div
              key={s.id}
              className="flex justify-between rounded-md border border-separator bg-surface px-3 py-1.5"
            >
              <span>{s.id.slice(0, 12)}…</span>
              <span>expires {s.expiresAt.slice(0, 10)}</span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}