"use client";

import { Button, Input, Label, TextField } from "@heroui/react";
import { useState } from "react";

import { changePasswordAction } from "@/lib/actions/password";

const fieldInput = "!h-8 !min-h-8 !px-2.5 !py-0 !text-[13px] leading-none";

export function ChangePasswordForm({ hasPassword }: { hasPassword: boolean }) {
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [pending, setPending] = useState(false);

  if (!hasPassword) {
    return (
      <p className="text-[13px] text-muted">
        This account has no password. Use the identity provider it was created
        with.
      </p>
    );
  }

  return (
    <form
      className="space-y-4"
      onSubmit={async (event) => {
        event.preventDefault();
        setPending(true);
        setError(null);
        setDone(false);

        try {
          const result = await changePasswordAction(
            new FormData(event.currentTarget),
          );

          if (result && "error" in result && result.error)
            setError(result.error);
          if (result && "ok" in result && result.ok) setDone(true);
        } catch {
          setError("Could not change the password. Try again.");
        }

        setPending(false);
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField isRequired autoComplete="current-password" name="current">
          <Label className="text-[12px] font-medium text-muted">
            Current password
          </Label>
          <Input className={fieldInput} type="password" />
        </TextField>
        <TextField isRequired autoComplete="new-password" name="next">
          <Label className="text-[12px] font-medium text-muted">
            New password
          </Label>
          <Input className={fieldInput} minLength={8} type="password" />
        </TextField>
      </div>
      {error ? <p className="text-[13px] text-danger">{error}</p> : null}
      {done ? (
        <p className="text-[13px] text-success">
          Password updated. Sign in again with the new password.
        </p>
      ) : null}
      <div className="flex justify-end">
        <Button
          className="text-[12px]"
          isDisabled={pending}
          size="sm"
          type="submit"
          variant="secondary"
        >
          {pending ? "Saving…" : "Update password"}
        </Button>
      </div>
    </form>
  );
}
