import type { Metadata } from "next";

import { headers } from "next/headers";
import NextLink from "next/link";
import { redirect } from "next/navigation";

import { Button } from "@/components/ui/form-controls";
import { VerkIcon } from "@/components/verk-logo";
import { auth } from "@/lib/auth";
import { decideAuthorizationAction } from "@/lib/actions/oauth";
import { requestOrigin } from "@/lib/mcp/oauth-metadata";
import { SCOPES, canonicalResource, parseScope } from "@/lib/oauth";
import { getAuthorizeRequest } from "@/lib/services/oauth";

export const metadata: Metadata = { title: "Authorize app" };

type Search = Record<string, string | string[] | undefined>;

const one = (value: string | string[] | undefined) =>
  Array.isArray(value) ? value[0] : value;

/**
 * Consent screen: `/oauth/authorize?response_type=code&client_id=&redirect_uri=&scope=&state=
 * &code_challenge=&code_challenge_method=S256`. A request with an unknown app or an unregistered
 * redirect URI is shown as an error and never redirected anywhere. An MCP client also sends
 * `resource` (RFC 8707): it must name this Verk, since that is the only server its tokens open.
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
  const scope = parseScope(one(params.scope));
  let app;

  try {
    if (one(params.response_type) !== "code")
      throw new Error("response_type must be code");
    if (!scope) throw new Error("Unknown scope");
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
          <p className="mt-2 text-sm leading-relaxed text-muted">
            {error instanceof Error
              ? error.message
              : "The request is not valid."}
          </p>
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
          access the{" "}
          <strong className="text-foreground">{app.team.name}</strong> team as{" "}
          <strong className="text-foreground">{session.user.email}</strong>.
        </p>
        <p className="rounded-md border border-separator bg-surface px-3 py-2 text-[13px] text-foreground">
          {SCOPES[scope!]}
        </p>
        <p className="text-[12px] leading-relaxed text-muted">
          You&apos;ll be sent back to{" "}
          <span className="break-all font-mono text-foreground">
            {redirectUri}
          </span>
          . You can revoke access any time from the team&apos;s OAuth settings.
        </p>
        <form action={decideAuthorizationAction} className="flex gap-2 pt-2">
          <input name="client_id" type="hidden" value={clientId} />
          <input name="redirect_uri" type="hidden" value={redirectUri} />
          <input name="code_challenge" type="hidden" value={codeChallenge} />
          <input name="code_challenge_method" type="hidden" value={method} />
          <input name="scope" type="hidden" value={scope!} />
          <input name="state" type="hidden" value={state} />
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
        </form>
      </div>
    </main>
  );
}
