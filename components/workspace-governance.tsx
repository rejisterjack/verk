"use client";

import { Button, Form, Input, Label, TextField } from "@heroui/react";
import { useState } from "react";

import { SelectField } from "@/components/ui/select-field";

type Credential = {
  id: string;
  provider: string;
  name: string;
  teamId: string | null;
  keyVersion: number;
  lastUsedAt: string | Date | null;
};
type ServiceAccount = {
  id: string;
  name: string;
  role: string;
  scopes: string[];
  allowedTeamIds: string[];
  tokenPrefix: string;
  revokedAt: string | Date | null;
};
type Policy = {
  id: string;
  name: string;
  actionPattern: string;
  minimumRole: string;
  requiresApproval: boolean;
  enabled: boolean;
};
type Proposal = {
  id: string;
  kind: string;
  reason: string | null;
  status: string;
  team: { name: string } | null;
  serviceAccount: { name: string } | null;
  proposedBy: { name: string | null; email: string } | null;
};

async function requestJson(url: string, init?: RequestInit) {
  const response = await fetch(url, {
    credentials: "same-origin",
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
  const body = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(body.error ?? "Request failed");
  }

  return body;
}

const compactInput = "!h-7 !min-h-7 !px-2.5 !py-0 !text-[12px] leading-none";
const fieldLabel = "!text-[12px] !font-medium !text-muted";

export function WorkspaceGovernance({
  workspaceId,
  teams,
  initialCredentials,
  initialServiceAccounts,
  initialPolicies,
  initialProposals,
}: {
  workspaceId: string;
  teams: Array<{ id: string; label: string }>;
  initialCredentials: Credential[];
  initialServiceAccounts: ServiceAccount[];
  initialPolicies: Policy[];
  initialProposals: Proposal[];
}) {
  const base = `/api/workspaces/${workspaceId}`;
  const [credentials, setCredentials] = useState(initialCredentials);
  const [accounts, setAccounts] = useState(initialServiceAccounts);
  const [policies, setPolicies] = useState(initialPolicies);
  const [proposals, setProposals] = useState(initialProposals);
  const [issuedToken, setIssuedToken] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function reload(path: string) {
    const body = await requestJson(`${base}/${path}`);

    if (path === "credentials") setCredentials(body.credentials ?? []);
    if (path === "service-accounts") setAccounts(body.serviceAccounts ?? []);
    if (path === "approval-policies") setPolicies(body.policies ?? []);
    if (path === "proposals") setProposals(body.proposals ?? []);
  }

  async function submit(
    event: React.FormEvent<HTMLFormElement>,
    path: string,
    data: (form: FormData) => Record<string, unknown>,
  ) {
    event.preventDefault();
    setMessage(null);
    const form = new FormData(event.currentTarget);

    try {
      const body = await requestJson(`${base}/${path}`, {
        method: "POST",
        body: JSON.stringify(data(form)),
      });

      if (body.token) setIssuedToken(body.token);
      event.currentTarget.reset();
      await reload(path);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Request failed");
    }
  }

  async function remove(path: string, id: string) {
    setMessage(null);
    try {
      await requestJson(`${base}/${path}?id=${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      await reload(path);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Request failed");
    }
  }

  async function review(id: string, decision: "approve" | "reject") {
    setMessage(null);
    try {
      await requestJson(`${base}/proposals/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ decision }),
      });
      await reload("proposals");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Review failed");
    }
  }

  return (
    <section className="space-y-6 rounded-xl border border-separator bg-overlay p-5 shadow-sm">
      <div>
        <h2 className="text-[14px] font-semibold text-foreground">
          Security and agent governance
        </h2>
        <p className="text-[12px] text-muted">
          Store integration secrets encrypted, issue scoped machine identities,
          and review their proposed changes.
        </p>
      </div>

      {message ? (
        <p className="rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-xs text-danger-soft-foreground">
          {message}
        </p>
      ) : null}
      {issuedToken ? (
        <div className="rounded-lg border border-warning/30 bg-warning-soft p-3 text-xs">
          <p className="font-semibold text-warning-soft-foreground">
            Copy this service-account token now. It will not be shown again.
          </p>
          <code className="mt-2 block break-all text-foreground">
            {issuedToken}
          </code>
          <Button
            className="mt-2"
            size="sm"
            variant="ghost"
            onPress={() => setIssuedToken(null)}
          >
            I saved it
          </Button>
        </div>
      ) : null}

      <div className="space-y-3 border-t border-separator pt-4">
        <div>
          <h3 className="text-[13px] font-semibold">Integration credentials</h3>
          <p className="text-[12px] text-muted">
            Reusing a provider and name rotates the secret in place.
          </p>
        </div>
        <Form
          data-compact-form
          className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,11rem)_auto] sm:items-end"
          onSubmit={(event) =>
            void submit(event, "credentials", (form) => ({
              provider: form.get("provider"),
              name: form.get("credentialName"),
              secret: form.get("secret"),
              teamId: form.get("credentialTeam") || null,
            }))
          }
        >
          <TextField isRequired name="provider">
            <Label className={fieldLabel}>Provider</Label>
            <Input className={compactInput} placeholder="github" />
          </TextField>
          <TextField isRequired name="credentialName">
            <Label className={fieldLabel}>Name</Label>
            <Input className={compactInput} placeholder="production" />
          </TextField>
          <TextField isRequired name="secret">
            <Label className={fieldLabel}>Secret</Label>
            <Input className={compactInput} type="password" />
          </TextField>
          <SelectField
            label="Team (optional)"
            name="credentialTeam"
            options={teams}
            placeholder="Workspace"
            size="sm"
          />
          <Button className="h-7 px-3 text-[12px]" size="sm" type="submit">
            Store
          </Button>
        </Form>
        <ul className="divide-y divide-separator rounded-lg border border-separator text-xs">
          {credentials.map((credential) => (
            <li
              key={credential.id}
              className="flex items-center gap-3 px-3 py-2"
            >
              <span className="min-w-0 flex-1 truncate">
                <strong>{credential.provider}</strong> / {credential.name}
              </span>
              <span className="text-muted">v{credential.keyVersion}</span>
              <Button
                size="sm"
                variant="ghost"
                onPress={() => void remove("credentials", credential.id)}
              >
                Delete
              </Button>
            </li>
          ))}
          {!credentials.length ? (
            <li className="px-3 py-2 text-muted">No stored credentials.</li>
          ) : null}
        </ul>
      </div>

      <div className="space-y-3 border-t border-separator pt-4">
        <h3 className="text-[13px] font-semibold">Service accounts</h3>
        <Form
          data-compact-form
          className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_9.5rem_minmax(0,1fr)_auto] sm:items-end"
          onSubmit={(event) =>
            void submit(event, "service-accounts", (form) => ({
              name: form.get("accountName"),
              role: form.get("accountRole") || "MEMBER",
              allowedTeamIds: form.get("accountTeam")
                ? [form.get("accountTeam")]
                : [],
              scopes: ["proposals:read", "proposals:write", "issues:write"],
            }))
          }
        >
          <TextField isRequired name="accountName">
            <Label className={fieldLabel}>Name</Label>
            <Input className={compactInput} placeholder="Release agent" />
          </TextField>
          <SelectField
            isRequired
            defaultValue="MEMBER"
            label="Role"
            name="accountRole"
            options={[
              { id: "MEMBER", label: "Member" },
              { id: "ADMIN", label: "Admin" },
            ]}
            size="sm"
          />
          <SelectField
            label="Allowed team"
            name="accountTeam"
            options={teams}
            placeholder="All teams"
            size="sm"
          />
          <Button className="h-7 px-3 text-[12px]" size="sm" type="submit">
            Create
          </Button>
        </Form>
        <ul className="divide-y divide-separator rounded-lg border border-separator text-xs">
          {accounts.map((account) => (
            <li key={account.id} className="flex items-center gap-3 px-3 py-2">
              <span className="min-w-0 flex-1 truncate">
                <strong>{account.name}</strong> · {account.tokenPrefix}…
              </span>
              <span
                className={account.revokedAt ? "text-danger" : "text-muted"}
              >
                {account.revokedAt ? "Revoked" : account.role}
              </span>
              {!account.revokedAt ? (
                <Button
                  size="sm"
                  variant="ghost"
                  onPress={() => void remove("service-accounts", account.id)}
                >
                  Revoke
                </Button>
              ) : null}
            </li>
          ))}
          {!accounts.length ? (
            <li className="px-3 py-2 text-muted">No service accounts.</li>
          ) : null}
        </ul>
      </div>

      <div className="space-y-3 border-t border-separator pt-4">
        <h3 className="text-[13px] font-semibold">Approval policies</h3>
        <Form
          data-compact-form
          className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_9.5rem_auto] sm:items-end"
          onSubmit={(event) =>
            void submit(event, "approval-policies", (form) => ({
              name: form.get("policyName"),
              actionPattern: form.get("actionPattern"),
              minimumRole: form.get("minimumRole") || "ADMIN",
              requiresApproval: true,
              enabled: true,
            }))
          }
        >
          <TextField isRequired name="policyName">
            <Label className={fieldLabel}>Name</Label>
            <Input className={compactInput} placeholder="Issue changes" />
          </TextField>
          <TextField isRequired name="actionPattern">
            <Label className={fieldLabel}>Action pattern</Label>
            <Input className={compactInput} placeholder="issue.*" />
          </TextField>
          <SelectField
            isRequired
            defaultValue="ADMIN"
            label="Reviewer role"
            name="minimumRole"
            options={[
              { id: "MEMBER", label: "Member" },
              { id: "ADMIN", label: "Admin" },
              { id: "OWNER", label: "Owner" },
            ]}
            size="sm"
          />
          <Button className="h-7 px-3 text-[12px]" size="sm" type="submit">
            Add policy
          </Button>
        </Form>
        <ul className="divide-y divide-separator rounded-lg border border-separator text-xs">
          {policies.map((policy) => (
            <li key={policy.id} className="flex items-center gap-3 px-3 py-2">
              <span className="min-w-0 flex-1 truncate">
                <strong>{policy.name}</strong> · {policy.actionPattern}
              </span>
              <span className="text-muted">{policy.minimumRole} approval</span>
              <Button
                size="sm"
                variant="ghost"
                onPress={() => void remove("approval-policies", policy.id)}
              >
                Delete
              </Button>
            </li>
          ))}
          {!policies.length ? (
            <li className="px-3 py-2 text-muted">
              No policies. Machine changes require admin approval by default.
            </li>
          ) : null}
        </ul>
      </div>

      <div className="space-y-3 border-t border-separator pt-4">
        <h3 className="text-[13px] font-semibold">Pending proposals</h3>
        <ul className="divide-y divide-separator rounded-lg border border-separator text-xs">
          {proposals
            .filter((proposal) => proposal.status === "PENDING")
            .map((proposal) => (
              <li
                key={proposal.id}
                className="flex flex-wrap items-center gap-2 px-3 py-2"
              >
                <span className="min-w-0 flex-1">
                  <strong>{proposal.kind}</strong> ·{" "}
                  {proposal.team?.name ?? "Team"}
                  {proposal.reason ? ` — ${proposal.reason}` : ""}
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  onPress={() => void review(proposal.id, "reject")}
                >
                  Reject
                </Button>
                <Button
                  size="sm"
                  onPress={() => void review(proposal.id, "approve")}
                >
                  Approve
                </Button>
              </li>
            ))}
          {!proposals.some((proposal) => proposal.status === "PENDING") ? (
            <li className="px-3 py-2 text-muted">No proposals waiting.</li>
          ) : null}
        </ul>
      </div>
    </section>
  );
}
