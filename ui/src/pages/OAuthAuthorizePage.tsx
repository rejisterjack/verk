import { useEffect, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { personal } from "../components/CloudGate";
import { apiFetch, invokeTauri, type Team, userMessage, VerkApiError } from "../lib/api";
import { Badge, Button } from "../components/UI";

interface OAuthClientInfo {
  id: string;
  name: string;
  clientId: string;
  redirectUris: string[];
  isDynamic: boolean;
}

export function OAuthAuthorizePage() {
  const [params] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();

  const clientId = params.get("client_id") ?? "";
  const redirectUri = params.get("redirect_uri") ?? "";
  const codeChallenge = params.get("code_challenge") ?? "";
  const codeChallengeMethod = params.get("code_challenge_method") ?? "S256";
  const scope = params.get("scope") ?? "read write mcp";
  const state = params.get("state") ?? "";

  const [choice, setSelectedTeamId] = useState("");
  const resource = params.get("resource");
  const resourceUrl = resource && URL.canParse(resource) ? new URL(resource) : null;
  const localResource = resourceUrl && resourceUrl.protocol === window.location.protocol
    && ["localhost", "127.0.0.1", "[::1]"].includes(resourceUrl.hostname)
    && resourceUrl.port === window.location.port && !resourceUrl.username && !resourceUrl.password;
  const requested = localResource && resourceUrl.pathname.startsWith("/api/mcp/teams/")
    ? resourceUrl.pathname.slice("/api/mcp/teams/".length) : "";
  const invalidResource = Boolean(resource && (!localResource || !/^\/api\/mcp(?:\/readonly|\/teams\/[A-Za-z0-9_-]+)?\/?$/.test(resourceUrl.pathname)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const meQuery = useQuery({
    queryKey: ["me"],
    queryFn: () =>
      apiFetch<{ user: { id: string; email: string; name?: string | null }; teams: Team[] }>(
        "/api/auth/me",
      ),
    retry: false,
  });

  const clientQuery = useQuery({
    queryKey: ["oauth-client", clientId],
    enabled: Boolean(clientId),
    queryFn: () =>
      apiFetch<{ client: OAuthClientInfo }>(
        `/api/oauth/clients/${encodeURIComponent(clientId)}`,
      ),
    retry: false,
  });

  useEffect(() => {
    if (!personal && meQuery.isError && meQuery.error instanceof VerkApiError && meQuery.error.status === 401) {
      navigate("/login", {
        replace: true,
        state: { returnTo: `${location.pathname}${location.search}` },
      });
    }
  }, [meQuery.isError, meQuery.error, navigate, location.pathname, location.search]);

  const teams = meQuery.data?.teams ?? [];
  const selectedTeamId = requested
    ? teams.find(t => t.id === requested)?.id ?? ""
    : teams.find(t => t.id === choice)?.id ?? (teams.length === 1 ? teams[0].id : "");

  const scopes = scope
    .split(/\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const client = clientQuery.data?.client;
  const callback = URL.canParse(redirectUri) ? new URL(redirectUri) : null;
  const redirectUriValid = Boolean(client && client.redirectUris.includes(redirectUri)
    && callback && !callback.username && !callback.password && !callback.hash
    && (callback.protocol === "https:" || (callback.protocol === "http:" && callback.port
      && callback.port !== "23817" && ["127.0.0.1", "localhost", "[::1]"].includes(callback.hostname))));
  const missingParams = !clientId || !redirectUri || !codeChallenge || codeChallengeMethod !== "S256";

  const redirectWithParams = async (nextParams: Record<string, string>) => {
    const target = new URL(redirectUri);
    for (const [key, value] of Object.entries(nextParams)) {
      if (value) target.searchParams.set(key, value);
    }
    if ("__TAURI_INTERNALS__" in window) {
      await invokeTauri(target.protocol === "http:" ? "deliver_mcp_callback" : "open_external_link", { url: target.href });
      navigate("/", { replace: true });
    } else {
      window.location.assign(target.href);
    }
  };

  const approve = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch<{ code: string }>("/api/oauth/authorize", {
        method: "POST",
        body: JSON.stringify({
          clientId,
          redirectUri,
          codeChallenge,
          scope,
          teamId: selectedTeamId,
        }),
      });
      await redirectWithParams({ code: res.code, state });
    } catch (err) {
      setError(userMessage(err, "Could not authorize client."));
      setBusy(false);
    }
  };

  const deny = async () => {
    if (redirectUriValid) {
      try {
        await redirectWithParams({ error: "access_denied", state });
      } catch {
        navigate("/", { replace: true });
      }
    } else {
      navigate("/", { replace: true });
    }
  };

  return (
    <main className="verk-scroll-thin flex h-full min-h-0 flex-1 flex-col items-center overflow-y-auto bg-background px-6 py-16">
      <div className="my-auto w-full max-w-[440px] rounded-xl border border-separator bg-surface p-6 shadow-popover">
        <div className="flex items-center gap-3">
          <img alt="" className="size-9 rounded-lg" src="/icon.svg" />
          <div>
            <h1 className="text-[18px] font-semibold text-foreground">Authorize AI client</h1>
            <p className="text-[12px] text-muted">
              OAuth 2.1 + PKCE · Zero manual API keys
            </p>
          </div>
        </div>

        {missingParams && (
          <div
            className="mt-4 rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-[12px] text-danger-soft-foreground"
            role="alert"
          >
            Invalid authorization request. Required parameters: client_id, redirect_uri, and S256
            code_challenge.
          </div>
        )}

        {clientQuery.isError && (
          <div
            className="mt-4 rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-[12px] text-danger-soft-foreground"
            role="alert"
          >
            Unknown OAuth client ({clientId}). Ask the client to register first.
          </div>
        )}

        {client && !redirectUriValid && (
          <div
            className="mt-4 rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-[12px] text-danger-soft-foreground"
            role="alert"
          >
            The requested redirect URI does not match this client’s registered callback URLs.
          </div>
        )}

        {error && (
          <div
            className="mt-4 rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-[12px] text-danger-soft-foreground"
            role="alert"
          >
            {error}
          </div>
        )}

        {invalidResource && <p className="mt-4 text-danger" role="alert">The requested resource does not match this Verk server. Copy the URL from MCP Hub.</p>}
        {meQuery.isError && personal && !missingParams && !invalidResource && redirectUriValid && (
          <div className="mt-5 space-y-3 text-[13px]">
            <p>Use the signed-in Verk window to review this request from {client?.name}. Only continue if you started the connection in your editor.</p>
            <a className="inline-block rounded-md bg-accent px-4 py-2 font-medium text-accent-foreground" href={`verk://oauth/authorize?${params.toString()}`}>Review in Verk</a>
            <p className="text-muted">Keep the desktop app running. If the link does not open, sign in to the app and start the connection again.</p>
          </div>
        )}
        {client && redirectUriValid && !missingParams && !invalidResource && meQuery.data && (
          <div className="mt-5 space-y-4">
            <div className="rounded-lg border border-separator bg-background p-4">
              <div className="text-[13px] font-medium text-foreground">
                <span className="font-semibold text-accent">{client.name}</span> wants to connect to
                your local Verk workspace via MCP.
              </div>
              <div className="mt-2 break-all font-mono text-[11px] text-muted">
                Callback: {redirectUri}
              </div>
              {scopes.includes("mcp") && !scopes.includes("read") && !scopes.includes("write") &&
                <p className="mt-2 text-[12px]">MCP access includes reading and writing team data.</p>}
              <div className="mt-3 flex flex-wrap gap-1.5">
                {scopes.map((s) => (
                  <Badge key={s} mono tone="accent">
                    {s}
                  </Badge>
                ))}
              </div>
            </div>

            {meQuery.data.teams.length > 0 ? (
              <div>
                <label className="block text-[12px] font-medium text-foreground" htmlFor="oauth-team">
                  Grant access to team
                </label>
                <select
                  className="mt-1 h-9 w-full rounded-md border border-separator bg-field-background px-3 text-[13px] text-foreground focus:border-accent focus:outline-none"
                  id="oauth-team"
                  disabled={Boolean(requested)}
                  onChange={(e) => setSelectedTeamId(e.target.value)}
                  value={selectedTeamId}
                >
                  {!selectedTeamId && <option value="">{requested ? "Requested team unavailable" : "Choose a team"}</option>}
                  {meQuery.data.teams.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} ({t.key})
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div
                className="rounded-md border border-warning/30 bg-background px-3 py-2 text-[12px] text-warning"
                role="alert"
              >
                Create a team in Verk first before connecting an MCP client.
              </div>
            )}

            <div className="flex items-center justify-between gap-2 pt-1">
              <Button disabled={busy} onClick={deny} size="md" type="button" variant="secondary">
                Deny
              </Button>
              <Button
                disabled={busy || !selectedTeamId}
                loading={busy}
                onClick={() => void approve()}
                size="md"
                type="button"
                variant="primary"
              >
                {busy ? "Authorizing…" : "Approve access"}
              </Button>
            </div>

            <p className="text-center text-[11px] text-muted">
              Signed in as {meQuery.data.user.email}. You can revoke access anytime in Settings →
              Connected Apps.
            </p>
          </div>
        )}
      </div>
    </main>
  );
}