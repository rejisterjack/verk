import { notFound, redirect } from "next/navigation";

import { ChangePasswordForm } from "@/components/change-password-form";
import { ConnectedAppsSettings } from "@/components/connected-apps-settings";
import { PasskeySettings } from "@/components/passkey-settings";
import { PrivacySettings } from "@/components/privacy-settings";
import { ProfileForm } from "@/components/profile-form";
import { SessionSettings } from "@/components/session-settings";
import { SettingsHeader, SettingsPage } from "@/components/settings-page";
import { TwoFactorSettings } from "@/components/two-factor-settings";
import { prisma } from "@/lib/db";
import { requireTeamBySlug } from "@/lib/rbac";
import { listPasskeys } from "@/lib/services/passkeys";
import { getTwoFactorStatus } from "@/lib/services/two-factor";

export default async function SettingsAccountPage({
  params,
}: {
  params: Promise<{ teamSlug: string }>;
}) {
  const { teamSlug } = await params;
  let teamCtx;

  try {
    teamCtx = await requireTeamBySlug(teamSlug, "GUEST");
  } catch {
    notFound();
  }

  const userId = teamCtx.user.id;

  if (!userId) redirect("/login");

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      name: true,
      email: true,
      passwordHash: true,
      accounts: { select: { provider: true } },
    },
  });

  if (!user) redirect("/login");

  const [twoFactor, passkeys] = await Promise.all([
    getTwoFactorStatus(userId),
    listPasskeys(userId),
  ]);

  const signInMethods = [
    user.passwordHash ? "Password" : null,
    ...user.accounts.map(
      (a) => a.provider.charAt(0).toUpperCase() + a.provider.slice(1),
    ),
  ].filter(Boolean);

  return (
    <SettingsPage className="space-y-6" width="sm">
      <SettingsHeader
        badge={
          signInMethods.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5">
              {signInMethods.map((method) => (
                <span
                  key={method}
                  className="rounded-full border border-separator bg-surface px-2.5 py-0.5 text-[11px] font-medium text-muted"
                >
                  {method}
                </span>
              ))}
            </div>
          ) : null
        }
        description={user.email}
        title="Account"
      />

      <section className="space-y-2" id="profile">
        <h2 className="px-0.5 text-[12px] font-medium text-muted">Profile</h2>
        <div className="rounded-lg border border-separator bg-surface/40 p-4">
          <ProfileForm email={user.email} name={user.name ?? ""} />
        </div>
      </section>

      <section className="space-y-2" id="security">
        <h2 className="px-0.5 text-[12px] font-medium text-muted">
          Password &amp; two-factor authentication
        </h2>
        <div className="divide-y divide-separator/70 rounded-lg border border-separator bg-surface/40">
          <div className="p-4">
            <ChangePasswordForm hasPassword={Boolean(user.passwordHash)} />
          </div>
          <div className="space-y-3 p-4">
            <h3 className="text-[13px] font-medium text-foreground">
              Two-factor sign-in
            </h3>
            <TwoFactorSettings
              enabled={twoFactor.enabled}
              hasPassword={Boolean(user.passwordHash)}
              recoveryLeft={twoFactor.recoveryLeft}
            />
          </div>
        </div>
      </section>

      <section className="space-y-2" id="passkeys">
        <h2 className="px-0.5 text-[12px] font-medium text-muted">Passkeys</h2>
        <div className="rounded-lg border border-separator bg-surface/40 p-4">
          <PasskeySettings
            passkeys={passkeys.map((passkey) => ({
              id: passkey.id,
              name: passkey.name,
              createdAt: passkey.createdAt.toISOString(),
              lastUsedAt: passkey.lastUsedAt?.toISOString() ?? null,
              backedUp: passkey.backedUp,
            }))}
          />
        </div>
      </section>

      <section className="space-y-2" id="sessions">
        <h2 className="px-0.5 text-[12px] font-medium text-muted">Sessions</h2>
        <div className="rounded-lg border border-separator bg-surface/40 p-4">
          <SessionSettings />
        </div>
      </section>

      <section className="space-y-2" id="connected-apps">
        <h2 className="px-0.5 text-[12px] font-medium text-muted">
          Connected apps
        </h2>
        <div className="rounded-lg border border-separator bg-surface/40 p-4">
          <ConnectedAppsSettings />
        </div>
      </section>

      <section className="space-y-2" id="privacy">
        <h2 className="px-0.5 text-[12px] font-medium text-muted">
          Data &amp; privacy
        </h2>
        <div className="rounded-lg border border-separator bg-surface/40 p-4">
          <PrivacySettings hasPassword={Boolean(user.passwordHash)} />
        </div>
      </section>
    </SettingsPage>
  );
}
