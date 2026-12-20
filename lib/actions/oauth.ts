"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { auth } from "@/lib/auth";
import { requestOrigin } from "@/lib/mcp/oauth-metadata";
import { parseScope, redirectWith } from "@/lib/oauth";
import { requireTeamBySlug } from "@/lib/rbac";
import * as oauth from "@/lib/services/oauth";

/** The consent screen's Allow / Deny. Only a signed-in user can reach the code issuing step. */
export async function decideAuthorizationAction(formData: FormData) {
  const session = await auth();

  if (!session?.user?.id) redirect("/login");
  const clientId = String(formData.get("client_id") ?? "");
  const redirectUri = String(formData.get("redirect_uri") ?? "");
  const codeChallenge = String(formData.get("code_challenge") ?? "");
  const state = String(formData.get("state") ?? "") || undefined;
  const scope = parseScope(String(formData.get("scope") ?? "read"));
  // The request is checked again here: the form is user-editable, so it is never trusted.
  const app = await oauth.getAuthorizeRequest({
    clientId,
    redirectUri,
    codeChallenge,
    codeChallengeMethod: String(formData.get("code_challenge_method") ?? ""),
  });

  // RFC 9207: the authorization response names its issuer, so a client can
  // check it against the one it recorded from the metadata document.
  const iss = requestOrigin({ headers: await headers() });

  if (formData.get("decision") !== "allow" || !scope) {
    redirect(redirectWith(redirectUri, { error: "access_denied", state, iss }));
  }
  let code: string;

  try {
    code = await oauth.issueCode({
      appId: app.id,
      userId: session.user.id,
      teamId: String(formData.get("team_id") ?? "") || null,
      redirectUri,
      codeChallenge,
      scope,
    });
  } catch {
    // The form is user-editable: a team the person is not in is a refusal, not a crash.
    redirect(redirectWith(redirectUri, { error: "access_denied", state, iss }));
  }

  redirect(redirectWith(redirectUri, { code, state, iss }));
}

export async function createOAuthAppAction(
  teamSlug: string,
  input: { name: string; redirectUris: string; confidential: boolean },
) {
  const { team, membership, user } = await requireTeamBySlug(teamSlug, "ADMIN");

  try {
    const result = await oauth.createOAuthApp(
      team.id,
      user.id!,
      {
        name: input.name,
        redirectUris: input.redirectUris.split(/\s+/),
        confidential: input.confidential,
      },
      membership.role,
      { id: user.id!, name: user.name, email: user.email },
    );

    revalidatePath(`/t/${teamSlug}/settings/oauth`);

    return {
      ok: true as const,
      clientId: result.app.clientId,
      clientSecret: result.clientSecret,
    };
  } catch (error) {
    return {
      error:
        error instanceof Error ? error.message : "Could not register the app",
    };
  }
}

export async function deleteOAuthAppAction(teamSlug: string, appId: string) {
  const { team, membership, user } = await requireTeamBySlug(teamSlug, "ADMIN");

  try {
    await oauth.deleteOAuthApp(team.id, appId, membership.role, {
      id: user.id!,
      name: user.name,
      email: user.email,
    });
    revalidatePath(`/t/${teamSlug}/settings/oauth`);

    return { ok: true as const };
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : "Could not delete",
    };
  }
}

/** Change an app's name or redirect URIs, or give a confidential app a new secret. */
export async function updateOAuthAppAction(
  teamSlug: string,
  appId: string,
  input: { name?: string; redirectUris?: string; rotateSecret: boolean },
) {
  const { team, membership, user } = await requireTeamBySlug(teamSlug, "ADMIN");

  try {
    const result = await oauth.updateOAuthApp(
      team.id,
      appId,
      {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.redirectUris !== undefined
          ? { redirectUris: input.redirectUris.split(/\s+/) }
          : {}),
        rotateSecret: input.rotateSecret,
      },
      membership.role,
      { id: user.id!, name: user.name, email: user.email },
    );
    revalidatePath(`/t/${teamSlug}/settings/oauth`);

    return { ok: true as const, clientSecret: result.clientSecret };
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : "Could not update",
    };
  }
}

/** A team admin ends one OAuth connection to their team. */
export async function revokeTeamOAuthGrantAction(
  teamSlug: string,
  keyId: string,
) {
  const { team, membership, user } = await requireTeamBySlug(teamSlug, "ADMIN");

  try {
    await oauth.revokeTeamOAuthGrant(team.id, keyId, membership.role, {
      id: user.id!,
      name: user.name,
      email: user.email,
    });
    revalidatePath(`/t/${teamSlug}/settings/oauth`);

    return { ok: true as const };
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : "Could not revoke",
    };
  }
}
