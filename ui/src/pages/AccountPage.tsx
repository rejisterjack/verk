import { display, locales, storeDisplay, type DisplayPrefs } from "../lib/localization";
import { disconnect, launchingWindow, personal } from "../components/CloudGate";
import { AccountPasskeys } from "../components/AccountPasskeys";
import { Infrastructure } from "../components/Infrastructure";
import { userMessage } from "../lib/api";
import { type FormEvent, useEffect, useState } from "react";
import { useNavigate, useOutletContext } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, type User } from "../lib/api";
import { IconAccount, IconDownload, IconLogout, IconShield } from "../components/Icons";
import { useToast } from "../components/Toast";
import { Avatar, Badge, Button, PageHeader } from "../components/UI";

export function AccountPage() {
  const { user } = useOutletContext<{ user: User }>();
  const navigate = useNavigate();
  useEffect(() => { if (location.hash === "#workspaces") document.getElementById("workspaces")?.scrollIntoView(); }, []);
  const qc = useQueryClient();
  const { toast } = useToast();
  const [name, setName] = useState(user?.name ?? "");
  const [savingProfile, setSavingProfile] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  async function signOut() {
    if (launchingWindow && !window.confirm("Sign out and stop active runs on this computer? Your saved connections and workspaces will be preserved.")) return;
    setSigningOut(true);
    try {
      if (launchingWindow) {
        qc.clear();
        await disconnect();
        return;
      }
      await apiFetch("/api/auth/logout", { method: "POST" });
      qc.clear();
      navigate("/login", { replace: true });
    } catch (error) {
      setSigningOut(false);
      toast({ title: userMessage(error, "Could not sign out"), tone: "danger" });
    }
  }

  const sessionsQ = useQuery({
    queryKey: ["sessions"],
    queryFn: () =>
      apiFetch<{ currentSessionId?:string; sessions: Array<{ id: string; expiresAt: string }> }>("/api/account/sessions"),
  });

  const revokeSession = async (id:string) => {
    if (!window.confirm("Sign out this session? Rotate your database credentials separately if a device is lost.")) return;
    try {
      await apiFetch("/api/account/sessions/" + encodeURIComponent(id), { method:"DELETE" });
      await sessionsQ.refetch();
    } catch (error) {
      toast({ title: userMessage(error, "Unable to revoke the session"), tone:"danger" });
    }
  };

  const saveProfile = async (e: FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      await apiFetch("/api/account/profile", {
        method: "PATCH",
        body: JSON.stringify({ name }),
      });
      await qc.invalidateQueries({ queryKey: ["me"] });
      toast({ title: "Profile updated", tone: "success" });
    } catch (err) {
      toast({
        title: "Update failed",
        description: userMessage(err, "Could not save profile"),
        tone: "danger",
      });
    } finally {
      setSavingProfile(false);
    }
  };

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        icon={<IconAccount size={15} />}
        title="Account & privacy"
        actions={
          <Button loading={signingOut} onClick={signOut}>
            <IconLogout size={14} />
            Sign out
          </Button>
        }
      />

      <div className="verk-scroll-thin flex-1 overflow-auto p-5">
        <div className="settings-content">
          {/* Profile Card */}
          <section className="rounded-lg border border-separator bg-background p-5">
            <div className="flex items-center gap-3 border-b border-separator pb-4">
              <Avatar name={user?.name || user?.email || "U"} size="lg" />
              <div>
                <h2 className="text-[14px] font-semibold text-foreground">
                  {user?.name || "Unnamed User"}
                </h2>
                <p className="font-mono text-[12px] text-muted">{user?.email}</p>
              </div>
            </div>
            <form className="mt-4 space-y-3" onSubmit={saveProfile}>
              <div>
                <label className="block text-[12px] font-medium text-foreground" htmlFor="profile-name">
                  Display name
                </label>
                <div className="mt-1.5 flex gap-2">
                  <input
                    id="profile-name"
                    className="h-8 flex-1 rounded-md border border-separator bg-field-background px-3 text-[13px] focus:border-accent focus:outline-none"
                    onChange={(e) => setName(e.target.value)}
                    value={name}
                  />
                  <Button loading={savingProfile} size="md" type="submit" variant="primary">
                    Save
                  </Button>
                </div>
              </div>
            </form>
          </section>

          <RegionalDisplay />
          {personal ? <Infrastructure /> : <AccountPasskeys userId={user.id} />}

          {/* Active Sessions & GDPR Export */}
          <section className="rounded-lg border border-separator bg-background p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <IconShield className="text-muted" size={14} />
                <h2 className="text-[14px] font-semibold text-foreground">Sessions & personal data</h2>
              </div>
              <a
                className="inline-flex h-7 items-center gap-1.5 rounded-md border border-separator bg-surface px-2.5 text-[12px] font-medium text-foreground transition-colors hover:bg-default"
                href="/api/account/export"
              >
                <IconDownload size={12} />
                Export my data
              </a>
            </div>
            <div className="mt-4 space-y-1.5">
              {(sessionsQ.data?.sessions ?? []).map((s, index) => (
                <div
                  key={s.id}
                  className="flex items-center justify-between rounded-lg border border-separator bg-surface/60 px-3 py-2 font-mono text-[12px]"
                >
                  <div className="flex items-center gap-2">
                    <Badge dot tone="success">
                      Active
                    </Badge>
                    <span className="text-foreground">{s.id === sessionsQ.data?.currentSessionId ? "This computer" : "Session " + (index + 1)}</span>
                  </div>
                  <span className="text-muted">expires {s.expiresAt.slice(0, 10)}</span>
                  {s.id !== sessionsQ.data?.currentSessionId && (
                    <Button variant="secondary" onClick={() => void revokeSession(s.id)}>Revoke</Button>
                  )}
                </div>
              ))}
            </div>
          </section>


        </div>
      </div>
    </div>
  );
}

function RegionalDisplay() {
  const [prefs, set] = useState<DisplayPrefs>(display);
  const [failed, setFailed] = useState(false);
  const language = prefs.locale === "system" ? undefined : prefs.locale;
  const field = "rounded-md border border-separator bg-field-background px-2 py-1 text-foreground";
  return (
    <section className="space-y-3 rounded-lg border border-separator bg-background p-5 text-[13px]">
      <h2 className="text-[14px] font-semibold text-foreground">Regional display</h2>
      <p className="text-muted">
        Choose date and number formats for this device. Spanish and Arabic include common errors and
        relative times. Other interface text remains in English.
      </p>
      <div className="flex flex-wrap gap-3">
        <label>
          Region{" "}
          <select
            className={field}
            value={prefs.locale}
            onChange={(e) => set({ ...prefs, locale: e.target.value as DisplayPrefs["locale"] })}
          >
            {Object.entries(locales).map(([v, label]) => (
              <option key={v} value={v}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Layout{" "}
          <select
            className={field}
            value={prefs.direction}
            onChange={(e) => set({ ...prefs, direction: e.target.value as DisplayPrefs["direction"] })}
          >
            <option value="auto">Automatic</option>
            <option value="ltr">Left to right</option>
            <option value="rtl">Right to left</option>
          </select>
        </label>
      </div>
      <p aria-live="polite">
        <bdi>{new Date().toLocaleString(language)}</bdi> ·{" "}
        <bdi>{(1234567.89).toLocaleString(language)}</bdi>
      </p>
      <Button
        size="sm"
        disabled={prefs.locale === display.locale && prefs.direction === display.direction}
        onClick={() => {
          try {
            storeDisplay(prefs);
            window.location.reload();
          } catch {
            setFailed(true);
          }
        }}
      >
        Save and reload
      </Button>
      {failed && (
        <p role="alert" className="text-danger">
          This device could not save your preferences.
        </p>
      )}
    </section>
  );
}
