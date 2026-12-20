"use client";

import { Button } from "@heroui/react";
import { useRouter } from "next/navigation";
import { useTransition } from "react";

type KeyRow = {
  id: string;
  name: string;
  prefix: string;
  readOnly: boolean;
  teamCount: number;
  holder: string;
  createdAt: Date;
  lastUsedAt: Date | null;
};

type GrantRow = {
  id: string;
  appName: string;
  selfRegistered: boolean;
  holder: string;
  team: string;
  access: string;
  createdAt: Date;
  lastUsedAt: Date | null;
};

const day = (value: Date | null) =>
  value ? value.toISOString().slice(0, 10) : "never";

/**
 * The credentials that can act in this workspace, for an administrator: every workspace key
 * its members hold and every OAuth connection into its teams. A row shows a prefix and never a
 * key; revoking ends the credential at once and is written to the audit log.
 */
export function WorkspaceCredentials({
  keys,
  grants,
  revokeKey,
  revokeGrant,
}: {
  keys: KeyRow[];
  grants: GrantRow[];
  revokeKey: (keyId: string) => Promise<void>;
  revokeGrant: (keyId: string) => Promise<void>;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const confirmAnd = (message: string, run: () => Promise<void>) => {
    if (!window.confirm(message)) return;
    startTransition(async () => {
      try {
        await run();
      } catch {
        // The action re-checks the actor; a refusal is shown by the page refreshing as it is.
      }
      router.refresh();
    });
  };

  return (
    <section className="space-y-4 rounded-xl border border-separator bg-overlay p-5 shadow-sm">
      <div>
        <h2 className="text-[14px] font-semibold text-foreground">
          API credentials
        </h2>
        <p className="text-[12px] text-muted">
          Workspace keys and OAuth connections that can act in this workspace.
          Each acts only where its holder still has a seat; revoking one ends it
          at once.
        </p>
      </div>

      <div className="space-y-2">
        <h3 className="text-[13px] font-medium text-foreground">
          Workspace keys
        </h3>
        {keys.length === 0 ? (
          <p className="rounded-lg border border-dashed border-separator px-4 py-3 text-center text-[12px] text-muted">
            No workspace keys.
          </p>
        ) : (
          <ul className="divide-y divide-separator rounded-lg border border-separator bg-surface">
            {keys.map((key) => (
              <li
                key={key.id}
                className="flex items-start gap-3 px-4 py-3"
                data-testid="workspace-key"
              >
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-medium">{key.name}</p>
                  <p className="text-[12px] text-muted">
                    {key.prefix}… · held by {key.holder} ·{" "}
                    {key.readOnly ? "Read only" : "Read and write"} ·{" "}
                    {key.teamCount
                      ? `${key.teamCount} ${key.teamCount === 1 ? "team" : "teams"}`
                      : "All their teams"}{" "}
                    · created {day(key.createdAt)} · last used{" "}
                    {day(key.lastUsedAt)}
                  </p>
                </div>
                <Button
                  className="text-xs text-danger"
                  isDisabled={pending}
                  size="sm"
                  variant="ghost"
                  onPress={() =>
                    confirmAnd(
                      "Revoke this key? It stops working at once.",
                      () => revokeKey(key.id),
                    )
                  }
                >
                  Revoke
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="space-y-2">
        <h3 className="text-[13px] font-medium text-foreground">
          OAuth connections
        </h3>
        {grants.length === 0 ? (
          <p className="rounded-lg border border-dashed border-separator px-4 py-3 text-center text-[12px] text-muted">
            No app is connected to a team in this workspace.
          </p>
        ) : (
          <ul className="divide-y divide-separator rounded-lg border border-separator bg-surface">
            {grants.map((grant) => (
              <li
                key={grant.id}
                className="flex items-start gap-3 px-4 py-3"
                data-testid="workspace-oauth-grant"
              >
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-medium">
                    {grant.appName}
                    {grant.selfRegistered ? (
                      <span className="ml-2 rounded-full bg-default px-2 py-0.5 text-[11px] text-muted">
                        Self-registered
                      </span>
                    ) : null}
                  </p>
                  <p className="text-[12px] text-muted">
                    Acting as {grant.holder} in {grant.team} · {grant.access} ·
                    authorized {day(grant.createdAt)} · last used{" "}
                    {day(grant.lastUsedAt)}
                  </p>
                </div>
                <Button
                  className="text-xs text-danger"
                  isDisabled={pending}
                  size="sm"
                  variant="ghost"
                  onPress={() =>
                    confirmAnd(
                      "Revoke this connection? The app stops acting in this workspace at once.",
                      () => revokeGrant(grant.id),
                    )
                  }
                >
                  Revoke
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
