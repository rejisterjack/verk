"use client";

import { Button, Form, Input, Label, TextField } from "@heroui/react";
import { useState } from "react";

import { SelectField } from "@/components/ui/select-field";
import {
  inviteMemberAction,
  leaveTeamAction,
  removeMemberAction,
  resendInviteAction,
  revokeInviteAction,
  updateMemberRoleAction,
} from "@/lib/actions/members";
import { ROLE_LABELS } from "@/lib/labels";

type Member = {
  id: string;
  role: "OWNER" | "ADMIN" | "MEMBER" | "GUEST";
  user: {
    id: string;
    name: string | null;
    email: string;
    image: string | null;
  };
};

type Invite = {
  id: string;
  email: string;
  role: "OWNER" | "ADMIN" | "MEMBER" | "GUEST";
  expiresAt: Date | string;
};

export function MembersSettings({
  teamSlug,
  members,
  invites,
  canAdmin,
}: {
  teamSlug: string;
  members: Member[];
  invites: Invite[];
  canAdmin: boolean;
}) {
  const [inviteUrl, setInviteUrl] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [leaveError, setLeaveError] = useState<string | null>(null);

  return (
    <div className="space-y-8">
      {canAdmin ? (
        <Form
          data-compact-form
          className="flex flex-wrap items-end gap-2.5 rounded-xl border border-separator bg-overlay p-4 shadow-sm"
          onSubmit={async (e) => {
            e.preventDefault();
            const form = e.currentTarget;

            setMessage(null);
            setInviteUrl(null);
            const formData = new FormData(form);
            const result = await inviteMemberAction(teamSlug, formData);

            if (result.error) {
              setMessage(result.error);

              return;
            }
            setInviteUrl(result.inviteUrl ?? null);
            setMessage(
              result.emailSent
                ? "Invite emailed. Link below if you want to share it too."
                : `Invite created. ${result.emailError ?? "Email not sent — copy the magic link below."}`,
            );
            form.reset();
          }}
        >
          <TextField
            isRequired
            className="min-w-56 flex-1"
            name="email"
            type="email"
          >
            <Label className="!text-[12px] !font-medium !text-muted">
              Email
            </Label>
            <Input
              className="!h-7 !min-h-7 !px-2.5 !py-0 !text-[12px] leading-none"
              placeholder="teammate@company.com"
            />
          </TextField>
          <SelectField
            className="w-full sm:w-36"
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
          <Button className="h-7 text-[12px]" size="sm" type="submit">
            Invite
          </Button>
          {message ? (
            <p className="w-full text-sm text-muted">{message}</p>
          ) : null}
          {inviteUrl ? (
            <div className="w-full space-y-1 rounded-lg border border-separator bg-surface p-3">
              <p className="text-xs font-medium text-foreground">
                Magic invite link
              </p>
              <div className="flex flex-wrap items-end gap-2">
                <TextField
                  isReadOnly
                  aria-label="Invite magic link"
                  className="flex-1"
                  value={inviteUrl}
                >
                  <Label>Invite link</Label>
                  <Input />
                </TextField>
                <Button
                  size="sm"
                  variant="secondary"
                  onPress={async () => {
                    await navigator.clipboard.writeText(inviteUrl);
                  }}
                >
                  Copy link
                </Button>
              </div>
            </div>
          ) : null}
        </Form>
      ) : null}

      <div className="overflow-x-auto rounded-xl border border-separator bg-overlay shadow-sm">
        <table className="w-full text-[13px]">
          <thead className="border-b border-separator bg-surface text-left text-muted">
            <tr>
              <th className="px-4 py-3">Member</th>
              <th className="px-4 py-3">Role</th>
              <th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody>
            {members.map((m) => (
              <tr
                key={m.id}
                className="border-b border-separator last:border-0"
              >
                <td className="px-4 py-3">
                  <div className="font-medium">{m.user.name ?? "Unnamed"}</div>
                  <div className="text-muted text-xs">{m.user.email}</div>
                </td>
                <td className="px-4 py-3">
                  {canAdmin ? (
                    <SelectField
                      hideLabel
                      aria-label={`Role for ${m.user.name ?? m.user.email}`}
                      className="min-w-[8.5rem]"
                      defaultValue={m.role}
                      label="Role"
                      name="role"
                      options={Object.entries(ROLE_LABELS).map(
                        ([id, label]) => ({ id, label }),
                      )}
                      size="sm"
                      onChange={async (key) => {
                        if (key == null) return;
                        const formData = new FormData();

                        formData.set("role", String(key));
                        await updateMemberRoleAction(teamSlug, m.id, formData);
                      }}
                    />
                  ) : (
                    ROLE_LABELS[m.role]
                  )}
                </td>
                <td className="px-4 py-3 text-right">
                  {canAdmin && m.role !== "OWNER" ? (
                    <Button
                      size="sm"
                      variant="danger"
                      onPress={async () => {
                        await removeMemberAction(teamSlug, m.id);
                      }}
                    >
                      Remove
                    </Button>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {invites.length > 0 ? (
        <div className="space-y-2">
          <h2 className="font-semibold">Pending invites</h2>
          <ul className="space-y-2">
            {invites.map((invite) => (
              <li
                key={invite.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-separator px-3 py-2 text-sm"
              >
                <span>
                  {invite.email} · {ROLE_LABELS[invite.role]}
                </span>
                {canAdmin ? (
                  <span className="flex gap-2">
                    <Button
                      size="sm"
                      variant="tertiary"
                      onPress={async () => {
                        const result = await resendInviteAction(
                          teamSlug,
                          invite.id,
                        );

                        if (result.inviteUrl) setInviteUrl(result.inviteUrl);
                      }}
                    >
                      Resend
                    </Button>
                    <Button
                      size="sm"
                      variant="tertiary"
                      onPress={async () => {
                        await revokeInviteAction(teamSlug, invite.id);
                      }}
                    >
                      Revoke
                    </Button>
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <form
        className="space-y-3 rounded-xl border border-danger/30 bg-overlay p-5 shadow-sm"
        onSubmit={async (event) => {
          event.preventDefault();
          setLeaveError(null);
          const result = await leaveTeamAction(
            teamSlug,
            new FormData(event.currentTarget),
          );

          if (result.error) {
            setLeaveError(result.error);

            return;
          }
          window.location.href = "/account";
        }}
      >
        <h2 className="font-semibold text-foreground">Leave team</h2>
        <p className="text-sm text-muted">
          Type {teamSlug} to leave. Your keys for this team stop working. Other
          members stay.
        </p>
        <TextField isRequired className="w-full max-w-sm" name="confirm">
          <Label className="!text-[12px] !font-medium !text-muted">
            Team slug
          </Label>
          <Input
            className="!h-8 !min-h-8 !px-2.5 !py-0 !text-[13px] leading-none"
            placeholder={teamSlug}
          />
        </TextField>
        {leaveError ? (
          <p className="text-danger text-sm">{leaveError}</p>
        ) : null}
        <Button
          className="h-8 border-danger/40 px-3 text-[12px] text-danger-soft-foreground hover:bg-danger-soft"
          size="sm"
          type="submit"
          variant="outline"
        >
          Leave team
        </Button>
      </form>
    </div>
  );
}
