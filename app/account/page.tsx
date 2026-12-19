import type { Metadata } from "next";

import NextLink from "next/link";
import { redirect } from "next/navigation";

import { ChangePasswordForm } from "@/components/change-password-form";
import { ConnectedAppsSettings } from "@/components/connected-apps-settings";
import { PasskeySettings } from "@/components/passkey-settings";
import { PrivacySettings } from "@/components/privacy-settings";
import { ProfileForm } from "@/components/profile-form";
import { SessionSettings } from "@/components/session-settings";
import { SubmitButton as Button } from "@/components/submit-button";
import { ThemeSwitch } from "@/components/theme-switch";
import { TwoFactorSettings } from "@/components/two-factor-settings";
import { logoutAction } from "@/lib/actions/auth";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { ROLE_LABELS } from "@/lib/labels";
import { listUserTeams } from "@/lib/rbac";
import { listPasskeys } from "@/lib/services/passkeys";
import { getTwoFactorStatus } from "@/lib/services/two-factor";

export const metadata: Metadata = { title: "Account" };

const SECTIONS = [
  { id: "profile", label: "Profile" },
  { id: "security", label: "Password & 2FA" },
  { id: "passkeys", label: "Passkeys" },
  { id: "sessions", label: "Sessions" },
  { id: "connected-apps", label: "Connected apps" },
  { id: "teams", label: "Teams" },
  { id: "privacy", label: "Data & privacy" },
] as const;

export default async function AccountPage({
  searchParams,
}: {
  searchParams: Promise<{ team?: string }>;
}) {
  const query = await searchParams;
  const session = await auth();

  if (!session?.user?.id) redirect("/login");

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: {
      name: true,
      email: true,
      image: true,
      passwordHash: true,
      accounts: { select: { provider: true } },
    },
  });

  if (!user) redirect("/login");

  const [memberships, twoFactor, passkeys] = await Promise.all([
    listUserTeams(session.user.id),
    getTwoFactorStatus(session.user.id),
    listPasskeys(session.user.id),
  ]);

  const activeMembership =
    (query.team
      ? memberships.find((m) => m.team.slug === query.team)
      : undefined) ?? memberships[0];
  const backHref = activeMembership
    ? `/t/${activeMembership.team.slug}/issues`
    : "/t";
  const backLabel = activeMembership
    ? `← Back to ${activeMembership.team.name}`
    : "← Back to teams";

  const signInMethods = [
    user.passwordHash ? "Password" : null,
    ...user.accounts.map(
      (a) => a.provider.charAt(0).toUpperCase() + a.provider.slice(1),
    ),
  ].filter(Boolean);

  return (
    <div className="flex min-h-screen flex-col bg-background">
      {/* App-native top header */}
      <header className="sticky top-0 z-20 border-b border-separator bg-background/95 backdrop-blur-md">
        <div className="mx-auto flex h-12 max-w-5xl items-center justify-between gap-4 px-4 md:px-6">
          <div className="flex items-center gap-3">
            <NextLink
              className="inline-flex h-7 items-center rounded-md border border-separator bg-surface px-2.5 text-[12px] font-medium text-foreground transition-colors hover:bg-default"
              href={backHref}
            >
              {backLabel}
            </NextLink>
            <span className="h-4 w-px bg-separator" />
            <span className="text-[13px] font-semibold tracking-tight text-foreground">
              Account
            </span>
          </div>

          <div className="flex items-center gap-2">
            <NextLink className="text-xs text-accent" href="/account/api">
              API keys
            </NextLink>
            <ThemeSwitch />
            <form action={logoutAction}>
              <Button
                className="h-8 px-3 text-[12px]"
                size="sm"
                type="submit"
                variant="secondary"
              >
                Sign out
              </Button>
            </form>
          </div>
        </div>
      </header>

      <div className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 px-4 py-6 md:flex-row md:gap-8 md:px-6 md:py-8">
        {/* Left section anchor nav */}
        <aside className="shrink-0 md:w-48">
          <nav
            aria-label="Account sections"
            className="flex flex-wrap gap-1 md:sticky md:top-20 md:flex-col"
          >
            {SECTIONS.map((section) => (
              <a
                key={section.id}
                className="rounded-md px-2.5 py-1.5 text-[13px] font-medium text-muted transition-colors hover:bg-default hover:text-foreground"
                href={`#${section.id}`}
              >
                {section.label}
              </a>
            ))}
          </nav>
        </aside>

        {/* Main account cards */}
        <main className="min-w-0 flex-1 space-y-6">
          <div className="border-b border-separator pb-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="text-[18px] font-semibold tracking-tight text-foreground">
                  {user.name || "Your account"}
                </h1>
                <p className="mt-0.5 text-[13px] text-muted">{user.email}</p>
              </div>
              {signInMethods.length > 0 ? (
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
              ) : null}
            </div>
          </div>

          {/* Profile */}
          <section
            className="scroll-mt-20 space-y-4 rounded-xl border border-separator bg-overlay p-5 shadow-sm"
            id="profile"
          >
            <div>
              <h2 className="text-[14px] font-semibold text-foreground">
                Profile
              </h2>
              <p className="text-[12px] text-muted">
                Update your display name and primary email address.
              </p>
            </div>
            <ProfileForm email={user.email} name={user.name ?? ""} />
          </section>

          {/* Password & 2FA */}
          <section
            className="scroll-mt-20 space-y-5 rounded-xl border border-separator bg-overlay p-5 shadow-sm"
            id="security"
          >
            <div>
              <h2 className="text-[14px] font-semibold text-foreground">
                Password &amp; two-factor authentication
              </h2>
              <p className="text-[12px] text-muted">
                Protect your account with a strong password and an authenticator
                app.
              </p>
            </div>
            <ChangePasswordForm hasPassword={Boolean(user.passwordHash)} />
            <div className="space-y-3 border-t border-separator pt-4">
              <h3 className="text-[13px] font-semibold text-foreground">
                Two-factor sign-in
              </h3>
              <TwoFactorSettings
                enabled={twoFactor.enabled}
                hasPassword={Boolean(user.passwordHash)}
                recoveryLeft={twoFactor.recoveryLeft}
              />
            </div>
          </section>

          {/* Passkeys */}
          <section
            className="scroll-mt-20 space-y-3 rounded-xl border border-separator bg-overlay p-5 shadow-sm"
            id="passkeys"
          >
            <h2 className="text-[14px] font-semibold text-foreground">
              Passkeys
            </h2>
            <PasskeySettings
              passkeys={passkeys.map((passkey) => ({
                id: passkey.id,
                name: passkey.name,
                createdAt: passkey.createdAt.toISOString(),
                lastUsedAt: passkey.lastUsedAt?.toISOString() ?? null,
                backedUp: passkey.backedUp,
              }))}
            />
          </section>

          {/* Sessions */}
          <section
            className="scroll-mt-20 space-y-3 rounded-xl border border-separator bg-overlay p-5 shadow-sm"
            id="sessions"
          >
            <h2 className="text-[14px] font-semibold text-foreground">
              Sessions
            </h2>
            <SessionSettings />
          </section>

          {/* Connected apps */}
          <section
            className="scroll-mt-20 space-y-3 rounded-xl border border-separator bg-overlay p-5 shadow-sm"
            id="connected-apps"
          >
            <h2 className="text-[14px] font-semibold text-foreground">
              Connected apps
            </h2>
            <ConnectedAppsSettings />
          </section>

          {/* Teams */}
          <section
            className="scroll-mt-20 space-y-3 rounded-xl border border-separator bg-overlay p-5 shadow-sm"
            id="teams"
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-[14px] font-semibold text-foreground">
                  Teams
                </h2>
                <p className="text-[12px] text-muted">
                  Teams you belong to across Verk.
                </p>
              </div>
              <NextLink
                className="inline-flex h-7 items-center rounded-md border border-separator bg-surface px-2.5 text-[12px] font-medium text-foreground transition-colors hover:bg-default"
                href="/onboarding"
              >
                + New team
              </NextLink>
            </div>
            {memberships.length > 0 ? (
              <ul className="divide-y divide-separator rounded-lg border border-separator bg-background">
                {memberships.map((m) => (
                  <li
                    key={m.id}
                    className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-[13px]"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span
                        className="truncate font-medium text-foreground"
                        title={m.team.name}
                      >
                        {m.team.name}
                      </span>
                      <span className="rounded-full border border-separator bg-surface px-2 py-0.5 text-[11px] font-medium text-muted">
                        {ROLE_LABELS[m.role] ?? m.role}
                      </span>
                    </div>
                    <NextLink
                      className="shrink-0 text-[12px] font-medium text-accent hover:underline"
                      href={`/t/${m.team.slug}/issues`}
                    >
                      Open →
                    </NextLink>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="rounded-lg border border-separator bg-surface/60 px-3.5 py-3 text-[13px] text-muted">
                You don&apos;t belong to any teams yet. Create a team to get
                started.
              </p>
            )}
          </section>

          {/* Data & privacy */}
          <section
            className="scroll-mt-20 space-y-3 rounded-xl border border-separator bg-overlay p-5 shadow-sm"
            id="privacy"
          >
            <h2 className="text-[14px] font-semibold text-foreground">
              Data &amp; privacy
            </h2>
            <PrivacySettings hasPassword={Boolean(user.passwordHash)} />
          </section>
        </main>
      </div>
    </div>
  );
}
