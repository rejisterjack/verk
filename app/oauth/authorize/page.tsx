import type { Metadata } from "next";

import { headers } from "next/headers";
import NextLink from "next/link";
import { redirect } from "next/navigation";

import { Button } from "@/components/ui/form-controls";
import { VerkIcon } from "@/components/verk-logo";
import { decideAuthorizationAction } from "@/lib/actions/oauth";
import { auth } from "@/lib/auth";
import { requestOrigin } from "@/lib/mcp/oauth-metadata";
import { SCOPES, canonicalResource, parseScope } from "@/lib/oauth";
import { listUserTeams } from "@/lib/rbac";
import { getAuthorizeRequest } from "@/lib/services/oauth";

export const metadata: Metadata = { title: "Authorize app" };

type Search = Record<string, string | string[] | undefined>;

const one = (value: string | string[] | undefined) =>
  Array.isArray(value) ? value[0] : value;

const READ_ONLY_COPY = `${SCOPES.read}. Nothing can be changed.`;

/**
 * Consent screen: `/oauth/authorize?response_type=code&client_id=&redirect_uri=&scope=&state=
 * &code_challenge=&code_challenge_method=S256`. A request with an unknown app or an unregistered
 * redirect URI is shown as an error and never redirected anywhere. An MCP client also sends
 * `resource` (RFC 8707): it must name this Verk, since that is the only server its tokens open.
 *
 * The person then chooses what to grant. A self-registered client (an MCP host that registered
 * itself) belongs to no team, so they pick the team; one a team admin registered is bound to its
 * team. And they choose the access level, up to what the client asked for: read and write, or
 * read only. Everything the form posts is checked again in the action.
 */
export default async function AuthorizePage({
  searchParams,
}: {
  searchParams: Promise<Search>;
}) {
  const params = await searchParams;
  const clientId = one(params.client_id) ?? "";
  const redirectUri = one(params.redirect_uri) ?? "";
  const codeChallenge = one(params.code_challenge) ?? "";
  const method = one(params.code_challenge_method) ?? "";
  const state = one(params.state) ?? "";
  const requested = parseScope(one(params.scope));
  let app: Awaited<ReturnType<typeof getAuthorizeRequest>>;

  try {
    if (one(params.response_type) !== "code") {
      throw new Error("response_type must be code");
    }
    if (!requested) throw new Error("Unknown scope");
    const resource = one(params.resource);

    if (
      resource &&
      !canonicalResource(resource, requestOrigin({ headers: await headers() }))
    ) {
      throw new Error(
        "resource must be this Verk deployment or one of its MCP endpoints",
      );
    }
    app = await getAuthorizeRequest({
      clientId,
      redirectUri,
      codeChallenge,
      codeChallengeMethod: method,
    });
  } catch (error) {
    return (
      <Refuse
        message={
          error instanceof Error ? error.message : "The request is not valid."
        }
      />
    );
  }
  const session = await auth();

  if (!session?.user?.id) {
    const back = new URLSearchParams();

    for (const [key, value] of Object.entries(params)) {
      const single = one(value);

      if (single !== undefined) back.set(key, single);
    }
    redirect(
      `/login?callbackUrl=${encodeURIComponent(`/oauth/authorize?${back.toString()}`)}`,
    );
  }

  const memberships = await listUserTeams(session.user.id);

  // A registered app is bound to its team; a self-registered one asks the person to choose.
  const teams = app.teamId
    ? memberships.filter((membership) => membership.team.id === app.teamId)
    : memberships;
  const fixedTeam = app.teamId
    ? (app.team?.name ?? teams[0]?.team.name ?? null)
    : null;

  if (app.teamId && fixedTeam === null) {
    return (
      <Refuse message="You are not a member of the team this app is registered to." />
    );
  }
  if (!app.teamId && teams.length === 0) {
    return (
      <Refuse message="You don't belong to a team yet. Create or join one first." />
    );
  }

  return (
    <main className="relative flex min-h-screen items-center justify-center overflow-hidden px-6 py-16 verk-grain">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 verk-grid [mask-image:radial-gradient(ellipse_75%_65%_at_50%_40%,black,transparent)]"
      />
      <div className="relative z-10 w-full max-w-md space-y-4 rounded-xl border border-separator bg-overlay p-6 text-sm shadow-xl sm:p-8">
        <VerkIcon glow={false} size={44} />
        <h1 className="font-display text-2xl font-semibold tracking-tight text-foreground">
          Authorize {app.name}
        </h1>
        <p className="leading-relaxed text-muted">
          <strong className="text-foreground">{app.name}</strong> wants to
          access Verk as{" "}
          <strong className="text-foreground">{session.user.email}</strong>. It
          acts with your own permissions, and only where you allow it below.
        </p>
        {app.isDynamic ? (
          <p className="rounded-md border border-separator bg-surface px-3 py-2 text-[12px] leading-relaxed text-muted">
            This app registered itself and has not been reviewed by Verk. Only
            continue if you started this connection yourself.
          </p>
        ) : null}

        <form action={decideAuthorizationAction} className="space-y-4">
          <input name="client_id" type="hidden" value={clientId} />
          <input name="redirect_uri" type="hidden" value={redirectUri} />
          <input name="code_challenge" type="hidden" value={codeChallenge} />
          <input name="code_challenge_method" type="hidden" value={method} />
          <input name="state" type="hidden" value={state} />

          <div className="space-y-1.5">
            {/* A native select with a real label and name: it submits with the form. */}
            <label
              className="text-[12px] font-medium text-muted"
              htmlFor="authorize-team"
            >
              Team
            </label>
            {fixedTeam !== null ? (
              <p
                className="rounded-md border border-separator bg-surface px-3 py-2 text-[13px] text-foreground"
                id="authorize-team"
              >
                {fixedTeam}
                <span className="ml-2 text-[12px] text-muted">
                  Fixed when the app was registered
                </span>
              </p>
            ) : (
              <select
                className="h-10 w-full rounded-md border border-separator bg-surface px-3 text-[13px] text-foreground"
                defaultValue={teams[0].team.id}
                id="authorize-team"
                name="team_id"
              >
                {teams.map((membership) => (
                  <option key={membership.team.id} value={membership.team.id}>
                    {membership.team.name}
                  </option>
                ))}
              </select>
            )}
          </div>

          <fieldset className="space-y-1.5">
            <legend className="text-[12px] font-medium text-muted">
              Access
            </legend>
            {requested === "write" ? (
              <div className="space-y-1.5">
                <div className="flex cursor-pointer items-start gap-2.5 rounded-md border border-separator bg-surface px-3 py-2 text-[13px] text-foreground">
                  <input
                    defaultChecked
                    className="mt-0.5 accent-accent"
                    id="authorize-scope-write"
                    name="scope"
                    type="radio"
                    value="write"
                  />
                  <label
                    className="cursor-pointer"
                    htmlFor="authorize-scope-write"
                  >
                    <span className="block font-medium">Read and write</span>
                    <span className="block text-[12px] text-muted">
                      {SCOPES.write}
                    </span>
                  </label>
                </div>
                <div className="flex cursor-pointer items-start gap-2.5 rounded-md border border-separator bg-surface px-3 py-2 text-[13px] text-foreground">
                  <input
                    className="mt-0.5 accent-accent"
                    id="authorize-scope-read"
                    name="scope"
                    type="radio"
                    value="read"
                  />
                  <label
                    className="cursor-pointer"
                    htmlFor="authorize-scope-read"
                  >
                    <span className="block font-medium">Read only</span>
                    <span className="block text-[12px] text-muted">
                      {READ_ONLY_COPY}
                    </span>
                  </label>
                </div>
              </div>
            ) : (
              <>
                <input name="scope" type="hidden" value="read" />
                <p className="rounded-md border border-separator bg-surface px-3 py-2 text-[13px] text-foreground">
                  <span className="block font-medium">Read only</span>
                  <span className="block text-[12px] text-muted">
                    {READ_ONLY_COPY}
                  </span>
                </p>
              </>
            )}
          </fieldset>

          <p className="text-[12px] leading-relaxed text-muted">
            You&apos;ll be sent back to{" "}
            <span className="break-all font-mono text-foreground">
              {redirectUri}
            </span>
            . You can revoke access any time from Account &rarr; Connected apps.
          </p>

          <div className="flex gap-2 pt-1">
            <Button
              className="h-10 flex-1"
              name="decision"
              type="submit"
              value="allow"
            >
              Allow
            </Button>
            <Button
              className="h-10 flex-1"
              name="decision"
              type="submit"
              value="deny"
              variant="outline"
            >
              Deny
            </Button>
          </div>
        </form>
      </div>
    </main>
  );
}

/** The refusal a person sees instead of a consent form. It is a page, never a redirect. */
function Refuse({ message }: { message: string }) {
  return (
    <main className="relative flex min-h-screen items-center justify-center overflow-hidden px-6 py-16 verk-grain">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 verk-grid [mask-image:radial-gradient(ellipse_75%_65%_at_50%_40%,black,transparent)]"
      />
      <div className="relative z-10 w-full max-w-[420px] rounded-xl border border-separator bg-overlay p-6 shadow-xl sm:p-8">
        <VerkIcon glow={false} size={44} />
        <h1 className="mt-5 font-display text-2xl font-semibold tracking-tight text-foreground">
          Can&apos;t authorize this app
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-muted">{message}</p>
        <NextLink
          className="mt-6 inline-flex h-10 w-full items-center justify-center rounded-md border border-separator bg-surface px-4 text-sm font-medium text-foreground transition-colors hover:bg-default"
          href="/t"
        >
          Go to teams
        </NextLink>
      </div>
    </main>
  );
}
