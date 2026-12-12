"use client";

import { Form, Input, Label, TextField } from "@heroui/react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { SubmitButton as Button } from "@/components/submit-button";
import { SelectField } from "@/components/ui/select-field";
import {
  inviteWorkspaceMemberAction,
  removeWorkspaceMemberAction,
  revokeWorkspaceInviteAction,
  updateWorkspaceMemberRoleAction,
} from "@/lib/actions/workspaces";
import { ROLE_LABELS } from "@/lib/labels";

type RoleName = "OWNER" | "ADMIN" | "MEMBER" | "GUEST";

type Member = {
  id: string;
  role: RoleName;
  user: { name: string | null; email: string };
};

type Invite = {
  id: string;
  email: string;
  role: RoleName;
};

const ASSIGNABLE: RoleName[] = ["ADMIN", "MEMBER", "GUEST"];
const compactInput = "!h-7 !min-h-7 !px-2.5 !py-0 !text-[12px] leading-none";

export function WorkspaceMembers({
  workspaceSlug,
  members,
  invites,
  canAdmin,
  actorRole,
}: {
  workspaceSlug: string;
  members: Member[];
  invites: Invite[];
  canAdmin: boolean;
  actorRole: RoleName;
}) {
  const router = useRouter();
  const [message, setMessage] = useState<string | null>(null);
  const [inviteUrl, setInviteUrl] = useState<string | null>(null);
  const roleOptions =
    actorRole === "OWNER"
      ? (["OWNER", ...ASSIGNABLE] as RoleName[])
      : ASSIGNABLE;

  return (
    <div className="space-y-4">
      {canAdmin ? (
        <Form
          data-compact-form
          className="flex flex-wrap items-end gap-2.5 rounded-lg border border-separator bg-surface/50 p-3"
          onSubmit={async (event) => {
            event.preventDefault();
            const form = event.currentTarget;

            setMessage(null);
            setInviteUrl(null);
            const result = await inviteWorkspaceMemberAction(
              workspaceSlug,
              new FormData(form),
            );

            if ("error" in result && result.error) {
              setMessage(result.error);

              return;
            }
            if ("inviteUrl" in result && result.inviteUrl) {
              setInviteUrl(result.inviteUrl);
              setMessage(
                result.emailSent
                  ? "Invite emailed. The link is below if you also want to share it."
                  : (result.emailError ?? "Copy the invite link below."),
              );
            }
            form.reset();
            router.refresh();
          }}
        >
          <TextField
            isRequired
            className="min-w-48 flex-1"
            name="email"
            type="email"
          >
            <Label className="text-[12px] font-medium text-muted">
              Invite by email
            </Label>
            <Input
              className={compactInput}
              placeholder="teammate@company.com"
            />
          </TextField>
          <SelectField
            className="w-36"
            defaultValue="MEMBER"
            fullWidth={false}
            label="Role"
            name="role"
            options={[
              { id: "MEMBER", label: "Member" },
              { id: "ADMIN", label: "Admin" },
              { id: "GUEST", label: "Guest" },
            ]}
            size="sm"
          />
          <Button className="h-7 px-3 text-[12px]" size="sm" type="submit">
            Invite
          </Button>
        </Form>
      ) : null}

      {message ? <p className="text-[12px] text-muted">{message}</p> : null}

      {inviteUrl ? (
        <div className="rounded-lg border border-separator bg-surface p-3">
          <TextField
            isReadOnly
            aria-label="Workspace invite link"
            value={inviteUrl}
          >
            <Label className="text-[12px] font-medium text-muted">
              Invite link
            </Label>
            <Input className={compactInput} />
          </TextField>
        </div>
      ) : null}

      <ul className="divide-y divide-separator rounded-lg border border-separator bg-background text-[13px]">
        {members.map((member) => {
          const locked = member.role === "OWNER" && actorRole !== "OWNER";

          return (
            <li
              key={member.id}
              className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5"
            >
              <div className="min-w-40 flex-1">
                <p className="font-medium text-foreground">
                  {member.user.name ?? member.user.email}
                </p>
                <p className="text-[12px] text-muted">{member.user.email}</p>
              </div>

              {canAdmin && !locked ? (
                <div className="flex flex-wrap items-center gap-2">
                  <form
                    data-compact-form
                    action={async (formData) => {
                      const result = await updateWorkspaceMemberRoleAction(
                        workspaceSlug,
                        member.id,
                        formData,
                      );

                      setMessage(
                        "error" in result && result.error ? result.error : null,
                      );
                      if (!("error" in result && result.error)) {
                        router.refresh();
                      }
                    }}
                    className="flex items-center gap-1.5"
                  >
                    <SelectField
                      hideLabel
                      className="w-28"
                      defaultValue={member.role}
                      fullWidth={false}
                      label="Role"
                      name="role"
                      options={roleOptions.map((role) => ({
                        id: role,
                        label: ROLE_LABELS[role],
                      }))}
                      size="sm"
                    />
                    <Button
                      className="h-7 px-2.5 text-[12px]"
                      size="sm"
                      type="submit"
                      variant="secondary"
                    >
                      Save
                    </Button>
                  </form>

                  <form
                    action={async () => {
                      const result = await removeWorkspaceMemberAction(
                        workspaceSlug,
                        member.id,
                      );

                      setMessage(
                        "error" in result && result.error ? result.error : null,
                      );
                      if (!("error" in result && result.error)) {
                        router.refresh();
                      }
                    }}
                  >
                    <Button
                      className="h-7 px-2 text-[12px] text-danger-soft-foreground hover:bg-danger-soft"
                      size="sm"
                      type="submit"
                      variant="ghost"
                    >
                      Remove
                    </Button>
                  </form>
                </div>
              ) : (
                <span className="rounded-full border border-separator bg-surface px-2 py-0.5 text-[11px] font-medium text-muted">
                  {ROLE_LABELS[member.role]}
                </span>
              )}
            </li>
          );
        })}
      </ul>

      {canAdmin && invites.length > 0 ? (
        <div className="space-y-2 pt-1">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">
            Pending invites ({invites.length})
          </p>
          <ul className="divide-y divide-separator rounded-lg border border-separator bg-background text-[12px]">
            {invites.map((invite) => (
              <li
                key={invite.id}
                className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className="truncate font-medium text-foreground"
                    title={invite.email}
                  >
                    {invite.email}
                  </span>
                  <span className="rounded-full border border-separator bg-surface px-2 py-0.5 text-[11px] text-muted">
                    {ROLE_LABELS[invite.role]}
                  </span>
                </div>
                <form
                  action={async () => {
                    const result = await revokeWorkspaceInviteAction(
                      workspaceSlug,
                      invite.id,
                    );

                    setMessage(
                      "error" in result && result.error ? result.error : null,
                    );
                    if (!("error" in result && result.error)) {
                      router.refresh();
                    }
                  }}
                >
                  <Button
                    className="h-6 px-2 text-[11px] text-danger-soft-foreground hover:bg-danger-soft"
                    size="sm"
                    type="submit"
                    variant="ghost"
                  >
                    Revoke
                  </Button>
                </form>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
