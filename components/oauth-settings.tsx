"use client";

import {
  Button,
  Checkbox,
  Input,
  Label,
  TextArea,
  TextField,
} from "@heroui/react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import {
  createOAuthAppAction,
  deleteOAuthAppAction,
  revokeTeamOAuthGrantAction,
  updateOAuthAppAction,
} from "@/lib/actions/oauth";

type AppRow = {
  id: string;
  name: string;
  clientId: string;
  redirectUris: string[];
  confidential: boolean;
  connections: number;
  lastUsedAt: Date | null;
};

type GrantRow = {
  id: string;
  appName: string;
  selfRegistered: boolean;
  user: string;
  access: string;
  createdAt: Date;
  expiresAt: Date | null;
  lastUsedAt: Date | null;
};

const compactInput = "!h-8 !min-h-8 !px-2.5 !py-0 !text-[13px] leading-none";
const day = (value: Date | null) =>
  value ? value.toISOString().slice(0, 10) : "never";

export function OAuthSettings({
  teamSlug,
  apps,
  grants,
  origin,
}: {
  teamSlug: string;
  apps: AppRow[];
  grants: GrantRow[];
  origin: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [name, setName] = useState("");
  const [uris, setUris] = useState("");
  const [confidential, setConfidential] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{
    clientId: string;
    clientSecret: string | null;
  } | null>(null);
  const [editing, setEditing] = useState<AppRow | null>(null);
  const [editName, setEditName] = useState("");
  const [editUris, setEditUris] = useState("");
  const [rotate, setRotate] = useState(false);
  const [rotated, setRotated] = useState<string | null>(null);

  function create() {
    setError(null);
    startTransition(async () => {
      const result = await createOAuthAppAction(teamSlug, {
        name,
        redirectUris: uris,
        confidential,
      });

      if ("error" in result) {
        setError(result.error ?? "Could not register");

        return;
      }
      setCreated({
        clientId: result.clientId,
        clientSecret: result.clientSecret,
      });
      setName("");
      setUris("");
      router.refresh();
    });
  }

  function remove(id: string) {
    if (
      !window.confirm("Delete this app? Every token it issued stops working.")
    )
      return;
    startTransition(async () => {
      const result = await deleteOAuthAppAction(teamSlug, id);

      if ("error" in result) setError(result.error ?? "Could not delete");
      else router.refresh();
    });
  }

  function edit(app: AppRow) {
    setError(null);
    setRotated(null);
    setEditing(app);
    setEditName(app.name);
    setEditUris(app.redirectUris.join("\n"));
    setRotate(false);
  }

  function save() {
    if (!editing) return;
    setError(null);
    setRotated(null);
    startTransition(async () => {
      const result = await updateOAuthAppAction(teamSlug, editing.id, {
        name: editName,
        redirectUris: editUris,
        rotateSecret: rotate,
      });

      if ("error" in result) {
        setError(result.error ?? "Could not update");

        return;
      }
      if (result.clientSecret) setRotated(result.clientSecret);
      setEditing(null);
      router.refresh();
    });
  }

  function revokeGrant(id: string) {
    if (
      !window.confirm(
        "Revoke this connection? The app stops acting on this team at once.",
      )
    )
      return;
    startTransition(async () => {
      const result = await revokeTeamOAuthGrantAction(teamSlug, id);

      if ("error" in result) setError(result.error ?? "Could not revoke");
      else router.refresh();
    });
  }

  return (
    <div className="space-y-6 text-sm">
      {created ? (
        <div className="rounded-lg border border-separator p-3">
          <p className="font-medium">App registered</p>
          <p className="mt-1">
            Client ID: <code className="font-mono">{created.clientId}</code>
          </p>
          {created.clientSecret ? (
            <p>
              Client secret:{" "}
              <code className="break-all font-mono" data-clarity-mask="true">
                {created.clientSecret}
              </code>
              <span className="block text-[12px] text-muted">
                Copy it now. It is never shown again.
              </span>
            </p>
          ) : (
            <p className="text-[12px] text-muted">
              Public client: it must use PKCE and has no secret.
            </p>
          )}
        </div>
      ) : null}
      {rotated ? (
        <div className="rounded-lg border border-separator p-3">
          <p className="font-medium">New client secret</p>
          <code
            className="mt-1 block break-all font-mono"
            data-clarity-mask="true"
          >
            {rotated}
          </code>
          <p className="mt-1 text-[12px] text-muted">
            The old secret stopped working. Copy this one now; it is never shown
            again.
          </p>
        </div>
      ) : null}

      <section className="space-y-3">
        {apps.length === 0 ? (
          <p className="rounded-xl border border-dashed border-separator px-4 py-6 text-center text-[13px] text-muted">
            No OAuth apps registered yet.
          </p>
        ) : (
          <ul className="divide-y divide-separator rounded-xl border border-separator bg-overlay shadow-sm">
            {apps.map((app) => (
              <li
                key={app.id}
                className="space-y-3 px-4 py-3"
                data-testid={`oauth-app-${app.clientId}`}
              >
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">{app.name}</p>
                    <p className="font-mono text-[12px] text-muted">
                      {app.clientId}
                    </p>
                    <p className="break-all text-[12px] text-muted">
                      {app.confidential ? "Confidential" : "Public (PKCE only)"}{" "}
                      · {app.redirectUris.join(", ")}
                    </p>
                    <p className="text-[12px] text-muted">
                      {app.connections} active{" "}
                      {app.connections === 1 ? "connection" : "connections"} ·
                      last used {day(app.lastUsedAt)}
                    </p>
                  </div>
                  <Button
                    className="text-xs"
                    isDisabled={pending}
                    size="sm"
                    variant="ghost"
                    onPress={() => edit(app)}
                  >
                    Edit
                  </Button>
                  <Button
                    className="text-xs text-danger"
                    isDisabled={pending}
                    size="sm"
                    variant="ghost"
                    onPress={() => remove(app.id)}
                  >
                    Delete
                  </Button>
                </div>
                {editing?.id === app.id ? (
                  <div className="space-y-3 rounded-lg border border-separator bg-surface p-3">
                    <TextField
                      className="w-full"
                      value={editName}
                      onChange={setEditName}
                    >
                      <Label className="!text-[12px] !font-medium !text-muted">
                        App name
                      </Label>
                      <Input className={compactInput} />
                    </TextField>
                    <TextField
                      className="w-full"
                      value={editUris}
                      onChange={setEditUris}
                    >
                      <Label className="!text-[12px] !font-medium !text-muted">
                        Redirect URIs, one per line
                      </Label>
                      <TextArea className="!h-20 !text-[13px]" />
                    </TextField>
                    {app.confidential ? (
                      <Checkbox
                        className="items-center"
                        isSelected={rotate}
                        onChange={setRotate}
                      >
                        <Checkbox.Content>
                          <Checkbox.Control>
                            <Checkbox.Indicator />
                          </Checkbox.Control>
                          <Label className="!text-[12px] !font-medium text-foreground">
                            Issue a new client secret (the old one stops
                            working)
                          </Label>
                        </Checkbox.Content>
                      </Checkbox>
                    ) : null}
                    <div className="flex gap-2">
                      <Button
                        className="h-8 px-3 text-[12px]"
                        isDisabled={
                          pending || !editName.trim() || !editUris.trim()
                        }
                        size="sm"
                        onPress={save}
                      >
                        Save
                      </Button>
                      <Button
                        className="h-8 px-3 text-[12px]"
                        isDisabled={pending}
                        size="sm"
                        variant="outline"
                        onPress={() => setEditing(null)}
                      >
                        Cancel
                      </Button>
                    </div>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-3 rounded-xl border border-separator bg-overlay p-5 shadow-sm">
        <h2 className="font-semibold text-foreground">Register an app</h2>
        <TextField className="w-full" value={name} onChange={setName}>
          <Label className="!text-[12px] !font-medium !text-muted">
            App name
          </Label>
          <Input className={compactInput} placeholder="App name" />
        </TextField>
        <TextField className="w-full" value={uris} onChange={setUris}>
          <Label className="!text-[12px] !font-medium !text-muted">
            Redirect URIs
          </Label>
          <TextArea
            className="!h-20 !text-[13px]"
            placeholder={
              "Redirect URIs, one per line\nhttps://example.com/callback"
            }
          />
        </TextField>
        <Checkbox
          className="items-center"
          isSelected={confidential}
          onChange={setConfidential}
        >
          <Checkbox.Content>
            <Checkbox.Control>
              <Checkbox.Indicator />
            </Checkbox.Control>
            <Label className="!text-[12px] !font-medium !text-foreground">
              Server-side app (gets a client secret)
            </Label>
          </Checkbox.Content>
        </Checkbox>
        {error ? <p className="text-danger">{error}</p> : null}
        <Button
          className="h-8 px-3 text-[12px]"
          isDisabled={pending || !name.trim() || !uris.trim()}
          size="sm"
          onPress={create}
        >
          Register app
        </Button>
      </section>

      <section className="space-y-3 rounded-xl border border-separator bg-overlay p-5 shadow-sm">
        <h2 className="font-semibold text-foreground">
          Connections to this team
        </h2>
        <p className="text-[12px] leading-relaxed text-muted">
          Every app that can act on this team right now, through a person who
          approved it. Self-registered apps registered themselves; the person
          chose this team and the access level on the consent screen. Revoking
          ends access and refresh together.
        </p>
        {grants.length === 0 ? (
          <p className="rounded-lg border border-dashed border-separator px-4 py-4 text-center text-[13px] text-muted">
            No app is connected to this team.
          </p>
        ) : (
          <ul className="divide-y divide-separator rounded-lg border border-separator bg-surface">
            {grants.map((grant) => (
              <li
                key={grant.id}
                className="flex items-start gap-3 px-4 py-3"
                data-testid="oauth-grant"
              >
                <div className="min-w-0 flex-1">
                  <p className="font-medium">
                    {grant.appName}
                    {grant.selfRegistered ? (
                      <span className="ml-2 rounded-full bg-default px-2 py-0.5 text-[11px] text-muted">
                        Self-registered
                      </span>
                    ) : null}
                  </p>
                  <p className="text-[12px] text-muted">
                    Acting as {grant.user} · {grant.access} · authorized{" "}
                    {day(grant.createdAt)} · last used {day(grant.lastUsedAt)}
                    {grant.expiresAt
                      ? ` · access token expires ${day(grant.expiresAt)}`
                      : ""}
                  </p>
                </div>
                <Button
                  className="text-xs text-danger"
                  isDisabled={pending}
                  size="sm"
                  variant="ghost"
                  onPress={() => revokeGrant(grant.id)}
                >
                  Revoke
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-1.5 rounded-xl border border-separator bg-overlay p-5 text-[12px] leading-relaxed text-muted shadow-sm">
        <h2 className="text-[13px] font-semibold text-foreground">
          How apps connect
        </h2>
        <p>
          Send people to{" "}
          <code className="break-all rounded bg-surface px-1 py-0.5 font-mono text-foreground">
            {origin}
            /oauth/authorize?response_type=code&amp;client_id=…&amp;redirect_uri=…&amp;scope=read|write&amp;state=…&amp;code_challenge=…&amp;code_challenge_method=S256
          </code>
          , then POST the returned code with your{" "}
          <code className="rounded bg-surface px-1 py-0.5 font-mono text-foreground">
            code_verifier
          </code>{" "}
          to{" "}
          <code className="rounded bg-surface px-1 py-0.5 font-mono text-foreground">
            {origin}/api/oauth/token
          </code>
          . The access token is a bearer token for the REST, GraphQL and MCP
          APIs, and the Linear-shaped endpoint at{" "}
          <code className="rounded bg-surface px-1 py-0.5 font-mono text-foreground">
            {origin}/api/graphql
          </code>{" "}
          accepts it raw in the Authorization header, as Linear&apos;s SDK sends
          a key.
        </p>
        <p>
          AI agents and MCP hosts (Cline, Claude Code, Cursor, VS Code, Codex,
          Windsurf) need nothing here: they register themselves at{" "}
          <code className="break-all rounded bg-surface px-1 py-0.5 font-mono text-foreground">
            {origin}/api/oauth/register
          </code>
          , each person approves the team and access level on the consent
          screen, and people revoke them under{" "}
          <strong className="font-medium text-foreground">
            Account &rarr; Connected apps
          </strong>
          . This page is for your own apps.
        </p>
      </section>
    </div>
  );
}
