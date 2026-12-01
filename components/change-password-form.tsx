"use client";

import { Button, Input, Label, TextField } from "@heroui/react";
import { useState } from "react";

import { changePasswordAction } from "@/lib/actions/password";

const fieldInput = "!h-10 !min-h-10 !px-3 !py-0 !text-sm leading-none";

export function ChangePasswordForm({ hasPassword }: { hasPassword: boolean }) {
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [pending, setPending] = useState(false);

  if (!hasPassword) {
    return (
      <p className="text-muted text-sm">
        This account has no password. Use the provider it was created with.
      </p>
    );
  }

  return (
    <form
      className="space-y-3"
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
      <TextField isRequired autoComplete="current-password" name="current">
        <Label className="text-muted">Current password</Label>
        <Input className={fieldInput} type="password" />
      </TextField>
      <TextField isRequired autoComplete="new-password" name="next">
        <Label className="text-muted">New password</Label>
        <Input className={fieldInput} minLength={8} type="password" />
      </TextField>
      {error ? <p className="text-danger text-sm">{error}</p> : null}
      {done ? (
        <p className="text-sm">
          Password updated. Sign in again with the new password.
        </p>
      ) : null}
      <Button isDisabled={pending} type="submit">
        {pending ? "Saving…" : "Update password"}
      </Button>
    </form>
  );
}
