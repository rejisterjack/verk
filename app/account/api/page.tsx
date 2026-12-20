import NextLink from "next/link";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";

import { KeyForm } from "./key-form";

import { auth } from "@/lib/auth";
import {
  keySettings,
  changeWorkspaceKey,
} from "@/lib/services/workspace-api-keys";

async function changeKey(
  _state: { token: string | null; error: string | null },
  form: FormData,
) {
  "use server";
  const session = await auth();

  if (!session?.user?.id) redirect("/login");
  const action = form.get("action");
  const id = String(form.get("keyId") ?? "");

  if (action !== "create" && action !== "revoke" && action !== "rotate")
    return { error: "Unknown action", token: null };
  try {
    const token = await changeWorkspaceKey(
      session.user.id,
      String(form.get("membershipId") ?? ""),
      action === "create"
        ? {
            action,
            name: String(form.get("name") ?? ""),
            readOnly: !form.has("write"),
            teamIds: form.getAll("teamIds").map(String),
          }
        : { action, id },
    );

    revalidatePath("/account/api");

    return { token, error: null };
  } catch {
    return {
      token: null,
      error: "Could not change this key. Refresh and try again.",
    };
  }
}

export default async function WorkspaceKeys() {
  const session = await auth();

  if (!session?.user?.id) redirect("/login");
  const memberships = await keySettings(session.user.id);

  return (
    <main className="mx-auto max-w-2xl space-y-5 px-5 py-8 text-sm">
      <NextLink className="text-accent" href="/account">
        Back to account
      </NextLink>
      <h1 className="text-xl font-semibold">Workspace API keys</h1>
      <p className="text-muted">
        Send a key in the Authorization header to <code>/api/graphql</code>.
        Access follows your current team memberships, within the teams you limit
        it to; a key with no limit reaches every team you belong to. Rotating a
        key immediately revokes the previous one and keeps its scope. Each
        change is written to the workspace&apos;s audit log.
      </p>
      {!memberships.length && <p>You have no workspace memberships.</p>}
      {memberships.map((m) => (
        <section
          key={m.id}
          className="space-y-4 rounded-lg border border-separator bg-surface p-4"
        >
          <h2 className="font-semibold">{m.workspace.name}</h2>
          <KeyForm
            action={changeKey}
            keys={m.credentials.map((key) => ({
              name: key.name,
              id: key.id,
              prefix: key.prefix,
              readOnly: key.readOnly,
              lastUsedAt: key.lastUsedAt,
              teamIds: key.allowedTeamIds,
            }))}
            membershipId={m.id}
            teams={m.user.memberships
              .filter(
                (membership) => membership.team.workspaceId === m.workspace.id,
              )
              .map((membership) => ({
                id: membership.teamId,
                name: membership.team.name,
              }))}
            writeAllowed={m.role !== "GUEST"}
          />
        </section>
      ))}
    </main>
  );
}
