"use client";

import { Button, Form, Input, Label, TextField } from "@heroui/react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { EmptyState } from "@/components/empty-state";
import { SelectField } from "@/components/ui/select-field";
import { createApiKeyAction, revokeApiKeyAction } from "@/lib/actions/api-keys";

type KeyRow = {
  id: string;
  name: string;
  prefix: string;
  role: string;
  createdAt: Date | string;
  lastUsedAt: Date | string | null;
};

/** Stable across SSR/CSR — avoids toLocaleString hydration mismatch. */
function formatUtcStamp(value: Date | string) {
  const iso = new Date(value).toISOString();

  return `${iso.slice(0, 16).replace("T", " ")} UTC`;
}

const ROLE_HINT: Record<string, string> = {
  GUEST: "Read-only",
  MEMBER: "Create and edit issues, comments, projects",
  ADMIN: "Everything a team admin can do",
};

export function ApiKeysSettings({
  teamSlug,
  keys,
  canAdmin,
  grantableRoles = ["GUEST", "MEMBER", "ADMIN"],
}: {
  teamSlug: string;
  keys: KeyRow[];
  canAdmin: boolean;
  /** Roles the current user may give a new key (never above their own). */
  grantableRoles?: string[];
}) {
  const router = useRouter();
  const [plaintext, setPlaintext] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!canAdmin) {
    return (
      <p className="text-muted text-sm">Only admins can manage API keys.</p>
    );
  }

  return (
    <div className="space-y-6">
      <Form
        data-compact-form
        className="flex flex-wrap items-end gap-2.5 rounded-xl border border-separator bg-overlay p-4 shadow-sm"
        onSubmit={async (e) => {
          e.preventDefault();
          const form = e.currentTarget;

          setError(null);
          setPlaintext(null);
          const formData = new FormData(form);
          const result = await createApiKeyAction(teamSlug, formData);

          if (result.error) {
            setError(result.error);

            return;
          }
          setPlaintext(result.plaintext ?? null);
          form.reset();
          router.refresh();
        }}
      >
        <TextField isRequired className="min-w-48 flex-1" name="name">
          <Label className="text-[12px] font-medium text-muted">Name</Label>
          <Input
            className="!h-7 !min-h-7 !px-2.5 !py-0 !text-[12px] leading-none"
            placeholder="Cursor agent"
          />
        </TextField>
        <SelectField
          className="w-full sm:w-72"
          defaultValue="MEMBER"
          fullWidth={false}
          label="Role"
          name="role"
          options={grantableRoles.map((role) => ({
            id: role,
            label: `${role.charAt(0) + role.slice(1).toLowerCase()} · ${ROLE_HINT[role]}`,
          }))}
          size="sm"
        />
        <Button className="h-7 px-3 text-[12px]" size="sm" type="submit">
          Create key
        </Button>
        {error ? <p className="w-full text-sm text-danger">{error}</p> : null}
        {plaintext ? (
          <div className="w-full space-y-2">
            <p className="text-sm text-warning">
              Copy this key now — it will not be shown again.
            </p>
            <div className="flex flex-wrap gap-2">
              <code
                className="flex-1 break-all rounded-lg border border-separator bg-surface px-3 py-2 text-xs"
                data-clarity-mask="true"
              >
                {plaintext}
              </code>
              <Button
                size="sm"
                variant="secondary"
                onPress={async () => {
                  await navigator.clipboard.writeText(plaintext);
                }}
              >
                Copy
              </Button>
            </div>
          </div>
        ) : null}
      </Form>

      {keys.length === 0 ? (
        <EmptyState
          description="Create an API key above to authenticate /api/mcp, /api/agent, or the REST API."
          title="No API keys yet"
        />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-separator bg-overlay shadow-sm">
          <table className="w-full text-sm">
            <thead className="border-b border-separator bg-surface text-left text-muted">
              <tr>
                <th className="px-4 py-3">Name</th>
                <th className="px-4 py-3">Prefix</th>
                <th className="px-4 py-3">Role</th>
                <th className="px-4 py-3">Last used</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody>
              {keys.map((key) => (
                <tr
                  key={key.id}
                  className="border-b border-separator last:border-0"
                >
                  <td className="px-4 py-3">{key.name}</td>
                  <td className="px-4 py-3 font-mono text-xs whitespace-nowrap">
                    {key.prefix}…
                  </td>
                  <td className="px-4 py-3 text-xs whitespace-nowrap">
                    {key.role.charAt(0) + key.role.slice(1).toLowerCase()}
                  </td>
                  <td className="px-4 py-3 text-muted whitespace-nowrap">
                    {key.lastUsedAt ? formatUtcStamp(key.lastUsedAt) : "Never"}
                  </td>
                  <td className="px-4 py-3 text-right whitespace-nowrap">
                    <Button
                      size="sm"
                      variant="danger"
                      onPress={async () => {
                        await revokeApiKeyAction(teamSlug, key.id);
                        setPlaintext(null);
                        router.refresh();
                      }}
                    >
                      Revoke
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
