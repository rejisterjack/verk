import { headers } from "next/headers";
import { notFound } from "next/navigation";

import { OAuthSettings } from "@/components/oauth-settings";
import { SettingsHeader, SettingsPage } from "@/components/settings-page";
import { requireTeamBySlug } from "@/lib/rbac";
import { listOAuthApps, listTeamOAuthGrants } from "@/lib/services/oauth";

export default async function OAuthSettingsPage({
  params,
}: {
  params: Promise<{ teamSlug: string }>;
}) {
  const { teamSlug } = await params;
  let teamCtx;

  try {
    teamCtx = await requireTeamBySlug(teamSlug, "ADMIN");
  } catch {
    notFound();
  }
  const [apps, grants] = await Promise.all([
    listOAuthApps(teamCtx.team.id, teamCtx.membership.role),
    listTeamOAuthGrants(teamCtx.team.id, teamCtx.membership.role),
  ]);
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:23817";
  const proto = h.get("x-forwarded-proto") ?? "http";
  const origin = process.env.AUTH_URL ?? `${proto}://${host}`;

  return (
    <SettingsPage width="md">
      <SettingsHeader
        description="Let other apps sign in with Verk. They use the authorization-code flow with PKCE, and every token can be revoked here. Admins only."
        title="OAuth apps"
      />
      <OAuthSettings
        apps={apps.map((app) => ({
          id: app.id,
          name: app.name,
          clientId: app.clientId,
          redirectUris: app.redirectUris,
          confidential: Boolean(app.clientSecretHash),
          connections: app._count.apiKeys,
          lastUsedAt: app.lastUsedAt,
        }))}
        grants={grants.map((grant) => ({
          id: grant.id,
          appName: grant.oauthApp?.name ?? "Unknown app",
          selfRegistered: grant.oauthApp?.isDynamic ?? false,
          user: grant.createdBy.name ?? grant.createdBy.email,
          access: grant.role === "GUEST" ? "Read only" : "Read and write",
          createdAt: grant.createdAt,
          expiresAt: grant.expiresAt,
          lastUsedAt: grant.lastUsedAt,
        }))}
        origin={origin}
        teamSlug={teamSlug}
      />
    </SettingsPage>
  );
}
