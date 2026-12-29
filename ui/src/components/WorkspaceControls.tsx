import {locale as regionalLocale} from "../lib/localization";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, userMessage, type Team } from "../lib/api";
import { Button, LoadError } from "./UI";
import { useToast, useReportError } from "./Toast";

const panel = "space-y-3 rounded-lg border border-separator bg-background p-4 text-[13px]";
const field =
  "mt-1 block w-full min-w-0 rounded-md border border-separator bg-surface px-2 py-1.5 text-foreground";
const hint = "text-[12px] text-muted";
type Policy = { enabled: boolean; provider: string; model: string; updatedAt: string };
type Usage = {
  enforcementEnabled: boolean;
  maxTeams: number | null;
  maxMembers: number | null;
  maxIssues: number | null;
  maxStorageBytes: number | null;
  used: { teams: number; members: number; issues: number; storageBytes: number };
};
type Manifest = { provider: string; version: string; scopes: string[] };
type Installation = {
  id: string;
  provider: string;
  status: string;
  scopes: string[];
  lastHealthError?: string;
};
type Delivery = {
  id: string;
  externalDeliveryId: string;
  status: string;
  attempts: number;
  errorSummary?: string;
};
type Action = { url: string; method?: string; body?: unknown };
const fields = [
  ["teams", "maxTeams", "Teams"],
  ["members", "maxMembers", "Members"],
  ["issues", "maxIssues", "Issues"],
  ["storageBytes", "maxStorageBytes", "Attachment bytes"],
] as const;

function useControl(team: Team) {
  const client = useQueryClient();
  const { toast } = useToast();
  return useMutation({
    mutationFn: ({ url, method = "POST", body }: Action) =>
      apiFetch<{ deduplicated?: boolean }>(url, { method, body: JSON.stringify(body) }),
    onSuccess: async (result) => {
      toast({ title: result.deduplicated ? "Already received" : "Changes saved", tone: "success" });
      await client.invalidateQueries({ queryKey: ["workspace-controls", team.workspaceId] });
      await client.invalidateQueries({ queryKey: ["issues", team.id] });
    },
    onError: () => void client.invalidateQueries({ queryKey: ["workspace-controls", team.workspaceId] }),
  });
}

function PolicyEditor({ team, policy }: { team: Team; policy: Policy }) {
  const [engine, setEngine] = useState(policy.provider);
  const save = useControl(team);
  return (
    <form
      className={panel}
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        save.mutate({
          url: "/api/workspaces/" + team.workspaceId + "/ai/policy",
          method: "PATCH",
          body: {
            enabled: data.has("enabled"),
            provider: engine,
            model: engine === "local" ? "deterministic" : String(data.get("model")).trim(),
            allowExternalProviders: false,
          },
        });
      }}
    >
      <h2 className="font-semibold">Local assistance</h2>
      <p className={hint}>
        Members can use selected documents in Coding agents. Only local processing is available.
      </p>
      <label className="flex items-center gap-2">
        <input name="enabled" type="checkbox" defaultChecked={policy.enabled} />
        Enable assistance for this workspace
      </label>
      <label className="block">
        Engine
        <select className={field} value={engine} onChange={(e) => setEngine(e.target.value)}>
          <option value="local">Built-in sentence summaries</option>
          <option value="ollama">Ollama on this device</option>
        </select>
      </label>
      {engine === "ollama" && (
        <label className="block">
          Installed model
          <input
            name="model"
            required
            maxLength={128}
            className={field}
            defaultValue={policy.provider === "ollama" ? policy.model : ""}
          />
        </label>
      )}
      {save.isError && <p role="alert">{userMessage(save.error)}</p>}
      <Button variant="primary" loading={save.isPending} type="submit">
        Save assistance settings
      </Button>
    </form>
  );
}

function UsageEditor({ team, data }: { team: Team; data: Usage }) {
  const save = useControl(team);
  return (
    <form
      className={panel}
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const limits = Object.fromEntries(
          fields.map(([, key]) => [key, form.get(key) ? Number(form.get(key)) : null]),
        );
        save.mutate({
          url: "/api/workspaces/" + team.workspaceId + "/usage",
          method: "PUT",
          body: { ...limits, enforcementEnabled: form.has("enabled") },
        });
      }}
    >
      <h2 className="font-semibold">Usage and limits</h2>
      <p className={hint}>Leave a limit blank for unlimited use. Lower limits only affect new additions.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {fields.map(([metric, key, label]) => (
          <label key={key}>
            {label} <span className={hint}>? {data.used[metric].toLocaleString(regionalLocale)} used</span>
            <input
              name={key}
              className={field}
              defaultValue={data[key] ?? ""}
              type="number"
              min={metric === "storageBytes" ? 0 : 1}
              max={Number.MAX_SAFE_INTEGER}
              placeholder="Unlimited"
            />
          </label>
        ))}
      </div>
      <label className="flex items-center gap-2">
        <input name="enabled" type="checkbox" defaultChecked={data.enforcementEnabled} />
        Enforce limits
      </label>
      {save.isError && <p role="alert">{userMessage(save.error)}</p>}
      <Button type="submit" loading={save.isPending}>
        Save limits
      </Button>
    </form>
  );
}

function ExtensionDetails({
  team,
  manifest,
  installed,
}: {
  team: Team;
  manifest: Manifest;
  installed?: Installation;
}) {
  const save = useControl(team);
  const [invalid, setInvalid] = useState(false);
  const active = installed && installed.status !== "revoked";
  const base = "/api/workspaces/" + team.workspaceId + "/extensions";
  const events = "/api/teams/" + team.id + "/connector-events";
  const imports = ["teams", "calendar", "figma", "jira"].includes(manifest.provider);
  const list = useQuery({
    queryKey: ["workspace-controls", team.workspaceId, "deliveries", installed?.id],
    enabled: !!active && imports,
    queryFn: () => apiFetch<{ deliveries: Delivery[] }>(base + "/" + installed?.id + "/deliveries"),
  });
  return (
    <div className="space-y-3">
      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          const scopes = new FormData(e.currentTarget).getAll("scope");
          save.mutate({
            url: base,
            body: { provider: manifest.provider, manifestVersion: manifest.version, manifest, scopes },
          });
        }}
      >
        <p className={hint}>
          Version {manifest.version} · {installed?.status ?? "Not installed"}
        </p>
        {installed?.lastHealthError && <p role="alert">{installed.lastHealthError}</p>}
        {manifest.scopes.map((scope) => (
          <label className="flex gap-2" key={scope}>
            <input
              type="checkbox"
              name="scope"
              value={scope}
              defaultChecked={!!active && installed.scopes.includes(scope)}
            />
            {scope.replace(":", " ? ")}
          </label>
        ))}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="primary" loading={save.isPending}>
            {active ? "Update permissions" : "Grant access"}
          </Button>
          {active && (
            <Button
              disabled={save.isPending}
              variant="danger"
              onClick={() => save.mutate({ url: base + "/" + installed.id, method: "DELETE" })}
            >
              Revoke access
            </Button>
          )}
        </div>
      </form>
      {active && imports && (
        <>
          <form
            className="space-y-2 border-t border-separator pt-3"
            onSubmit={(e) => {
              e.preventDefault();
              const data = new FormData(e.currentTarget);
              try {
                const payload: unknown = JSON.parse(String(data.get("payload")));
                setInvalid(false);
                save.mutate({
                  url: events,
                  body: { provider: manifest.provider, deliveryId: data.get("delivery"), payload },
                });
              } catch {
                setInvalid(true);
              }
            }}
          >
            <p>Import an event as an issue in {team.name}</p>
            <label className="block">
              Delivery ID
              <input className={field} name="delivery" required maxLength={256} />
            </label>
            <label className="block">
              Event JSON
              <textarea className={field} name="payload" required rows={4} />
            </label>
            <p className={hint}>
              Only include the event content. Remove credentials and personal data first.
            </p>
            {invalid && <p role="alert">Enter valid JSON.</p>}
            <Button loading={save.isPending} type="submit">
              Import event
            </Button>
          </form>
          {list.isError && <LoadError query={list} />}
          {list.data?.deliveries.map((item) => (
            <div className="flex flex-wrap items-center gap-2" key={item.id}>
              <span className="min-w-0 flex-1 break-all">{item.externalDeliveryId}</span>
              <span className={hint}>
                {item.status} · {item.attempts} attempts
              </span>
              {["failed", "pending"].includes(item.status) && (
                <Button
                  disabled={save.isPending}
                  onClick={() => save.mutate({ url: events + "/" + item.id + "/retry" })}
                >
                  Retry
                </Button>
              )}
            </div>
          ))}
        </>
      )}
      {save.isError && <p role="alert">{userMessage(save.error)}</p>}
    </div>
  );
}

export function WorkspaceControls({ team }: { team: Team }) {
  const key = ["workspace-controls", team.workspaceId];
  const base = "/api/workspaces/" + team.workspaceId;
  const [chosen, select] = useState("github");
  const usage = useQuery({ queryKey: [...key, "usage"], queryFn: () => apiFetch<Usage>(base + "/usage") });
  const policy = useQuery({
    queryKey: [...key, "policy"],
    queryFn: () => apiFetch<Policy>(base + "/ai/policy"),
    enabled: usage.isSuccess,
  });
  const extensions = useQuery({
    queryKey: [...key, "extensions"],
    queryFn: () => apiFetch<{ catalog: Manifest[]; installations: Installation[] }>(base + "/extensions"),
    enabled: usage.isSuccess,
  });
  const manifest = extensions.data?.catalog.find((m) => m.provider === chosen);
  const installed = extensions.data?.installations.find((m) => m.provider === chosen);
  if (usage.isError) return <LoadError query={usage} />;
  if (usage.isPending) return <p role="status">Loading workspace settings…</p>;
  return (
    <div className="space-y-4">
      <section className={panel}>
        <h2 className="font-semibold">Extensions</h2>
        <p className={hint}>
          Grant workspace permissions here. Provider accounts and signing credentials are configured
          separately.
        </p>
        {extensions.isError && <LoadError query={extensions} />}
        <label className="block">
          Provider
          <select className={field} value={chosen} onChange={(e) => select(e.target.value)}>
            {extensions.data?.catalog.map((m) => (
              <option key={m.provider} value={m.provider}>
                {m.provider}
              </option>
            ))}
          </select>
        </label>
        {manifest && (
          <ExtensionDetails
            key={chosen + installed?.status + installed?.scopes.join()}
            team={team}
            manifest={manifest}
            installed={installed}
          />
        )}
        {chosen === "slack" && ["OWNER", "ADMIN"].includes(team.role) && (
          <SlackBindings team={team} installed={installed} />
        )}
      </section>
      {policy.isError && <LoadError query={policy} />}
      {policy.data && (
        <PolicyEditor
          key={policy.data.provider + policy.data.model + policy.data.enabled}
          team={team}
          policy={policy.data}
        />
      )}
      <UsageEditor team={team} data={usage.data} />
    </div>
  );
}

export function LocalAssistance({ team }: { team: Team }) {
  const base = "/api/workspaces/" + team.workspaceId;
  const policy = useQuery({
    queryKey: ["workspace-controls", team.workspaceId, "policy"],
    queryFn: () => apiFetch<Policy>(base + "/ai/policy"),
  });
  const [open, setOpen] = useState(false);
  const docs = useQuery({
    queryKey: ["assistance-documents", team.id],
    enabled: open,
    queryFn: () =>
      apiFetch<{ documents: { id: string; title: string }[] }>("/api/teams/" + team.id + "/documents"),
  });
  const draft = useMutation({
    mutationFn: (data: FormData) =>
      apiFetch<{ output: string; evidence: { documentId: string; title: string; revision: number }[] }>(
        base + "/ai/generate",
        {
          method: "POST",
          body: JSON.stringify({
            purpose: data.get("purpose"),
            prompt: data.get("prompt"),
            evidenceDocumentIds: data.getAll("sources"),
          }),
        },
      ),
  });
  if (!policy.data?.enabled) return null;
  return (
    <details className={panel} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="cursor-pointer font-semibold">Local assistance</summary>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          draft.mutate(new FormData(e.currentTarget));
        }}
      >
        <label className="block">
          Task
          <select name="purpose" className={field}>
            <option value="summary">Summarize</option>
            {policy.data.provider === "ollama" && (
              <>
                <option value="draft">Draft</option>
                <option value="suggestions">Suggest next steps</option>
              </>
            )}
          </select>
        </label>
        <label className="block">
          Text or question
          <textarea className={field} name="prompt" required maxLength={16000} rows={4} />
        </label>
        {docs.isError && <LoadError query={docs} />}
        {!!docs.data?.documents.length && (
          <fieldset className="max-h-40 overflow-auto">
            <legend>Sources · choose up to eight</legend>
            {docs.data.documents.map((doc) => (
              <label className="flex gap-2" key={doc.id}>
                <input name="sources" type="checkbox" value={doc.id} />
                {doc.title}
              </label>
            ))}
          </fieldset>
        )}
        <Button loading={draft.isPending} variant="primary" type="submit">
          Prepare for review
        </Button>
      </form>
      {draft.isError && <p role="alert">{userMessage(draft.error)}</p>}
      {draft.data && (
        <div aria-live="polite">
          <label>
            Review and edit before sharing
            <textarea className={field} key={draft.submittedAt} defaultValue={draft.data.output} rows={8} />
          </label>
          {draft.data.evidence.map((doc) => (
            <p className={hint} key={doc.documentId}>
              {doc.title} · revision {doc.revision}
            </p>
          ))}
        </div>
      )}
    </details>
  );
}

type Mapping = {
  id: string;
  slackTeamId: string;
  slackUserId: string;
  slackChannelId: string | null;
  userId: string;
  active: boolean;
};
type Member = { userId: string; name: string | null; email: string; role: string };
function SlackBindings({ team, installed }: { team: Team; installed?: Installation }) {
  const api = "/api/teams/" + team.id;
  const path = api + "/slack/mappings";
  const client = useQueryClient();
  const report = useReportError();
  const mappings = useQuery({
    queryKey: [path],
    queryFn: () => apiFetch<{ mappings: Mapping[]; signingConfigured: boolean }>(path),
  });
  const members = useQuery({
    queryKey: ["members", team.id, "slack"],
    queryFn: () => apiFetch<{ members: Member[] }>(api + "/members"),
  });
  const save = useMutation({
    mutationFn: (action: FormData | string) =>
      typeof action === "string"
        ? apiFetch(path + "/" + action, { method: "DELETE" })
        : apiFetch(path, { method: "POST", body: JSON.stringify(Object.fromEntries(action)) }),
    onError: report,
    onSuccess: () => client.invalidateQueries({ queryKey: [path] }),
  });
  if (mappings.isError) return <LoadError query={mappings} />;
  if (members.isError) return <LoadError query={members} />;
  if (!mappings.data || !members.data) return <p>Loading Slack mappings…</p>;
  const first = mappings.data.mappings[0];
  const allowed =
    installed?.status === "active" &&
    installed.scopes.includes("issues:write") &&
    installed.scopes.includes("webhooks:receive");
  return (
    <div className="space-y-3 border-t border-separator pt-3">
      <h3 className="font-medium">Slack identities for {team.name}</h3>
      <p className={hint}>
        Map each Slack user to an active team member. Remove all bindings before changing the channel.
      </p>
      {!mappings.data.signingConfigured && (
        <p className="text-warning">
          Set SLACK_SIGNING_SECRET in the local server environment and restart to receive Slack events.
        </p>
      )}
      {mappings.data.mappings.map((mapping) => {
        const member = members.data.members.find((m) => m.userId === mapping.userId);
        return (
          <div className="flex items-center justify-between gap-2" key={mapping.id}>
            <div className="min-w-0">
              <p className="truncate">
                {mapping.slackUserId} → {member?.name || member?.email || "Removed user"}
              </p>
              <p className={hint}>
                {mapping.slackTeamId} · {mapping.slackChannelId} {!mapping.active && "· Inactive"}
              </p>
            </div>
            <Button size="xs" disabled={save.isPending} onClick={() => save.mutate(mapping.id)}>
              Unlink
            </Button>
          </div>
        );
      })}
      {!allowed ? (
        <p className={hint}>Grant webhook receipt and issue writing to link a member.</p>
      ) : (
        <form
          key={first?.id ?? "new"}
          className="grid gap-3 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            const form = e.currentTarget;
            save.mutate(new FormData(form), { onSuccess: () => form.reset() });
          }}
        >
          <label>
            Slack workspace ID
            <input
              className={field}
              name="slackTeamId"
              required
              maxLength={64}
              readOnly={!!first}
              defaultValue={first?.slackTeamId}
            />
          </label>
          <label>
            Slack channel ID
            <input
              className={field}
              name="slackChannelId"
              required
              maxLength={64}
              readOnly={!!first?.slackChannelId}
              defaultValue={first?.slackChannelId ?? ""}
            />
          </label>
          <label>
            Slack user ID
            <input className={field} name="slackUserId" required maxLength={64} />
          </label>
          <label>
            Verk member
            <select className={field} name="userId" required defaultValue="">
              <option disabled value="">
                Choose a member
              </option>
              {members.data.members
                .filter((m) => m.role !== "GUEST")
                .map((m) => (
                  <option key={m.userId} value={m.userId}>
                    {m.name || m.email}
                  </option>
                ))}
            </select>
          </label>
          <Button type="submit" loading={save.isPending} variant="primary">
            Link member
          </Button>
        </form>
      )}
    </div>
  );
}
