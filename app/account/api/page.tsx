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
        Access follows your current team memberships. Rotating a key immediately
        revokes the previous one.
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
            keys={m.credentials}
            membershipId={m.id}
            writeAllowed={m.role !== "GUEST"}
          />
        </section>
      ))}
    </main>
  );
}
