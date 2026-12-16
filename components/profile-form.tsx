"use client";

import { Button, Input, Label, TextField } from "@heroui/react";
import { useState } from "react";

import { updateProfileAction } from "@/lib/actions/profile";

const fieldInput = "!h-8 !min-h-8 !px-2.5 !py-0 !text-[13px] leading-none";

export function ProfileForm({ name, email }: { name: string; email: string }) {
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  return (
    <form
      className="space-y-4"
      onSubmit={async (event) => {
        event.preventDefault();
        setPending(true);
        setError(null);
        setMessage(null);

        try {
          const result = await updateProfileAction(
            new FormData(event.currentTarget),
          );

          if (result && "error" in result && result.error)
            setError(result.error);
          if (result && "message" in result && result.message) {
            setMessage(result.message);
          }
        } catch {
          setError("Could not update the profile. Try again.");
        }

        setPending(false);
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField isRequired defaultValue={name} name="name">
          <Label className="text-[12px] font-medium text-muted">Name</Label>
          <Input className={fieldInput} maxLength={100} />
        </TextField>
        <TextField isRequired defaultValue={email} name="email">
          <Label className="text-[12px] font-medium text-muted">Email</Label>
          <Input className={fieldInput} type="email" />
        </TextField>
      </div>
      <TextField autoComplete="current-password" name="password">
        <Label className="text-[12px] font-medium text-muted">
          Current password
        </Label>
        <Input
          className={fieldInput}
          placeholder="Required only when changing your email address"
          type="password"
        />
      </TextField>
      {error ? <p className="text-[13px] text-danger">{error}</p> : null}
      {message ? <p className="text-[13px] text-success">{message}</p> : null}
      <div className="flex justify-end border-t border-separator pt-3">
        <Button
          className="text-[12px]"
          isDisabled={pending}
          size="sm"
          type="submit"
        >
          {pending ? "Saving…" : "Save profile"}
        </Button>
      </div>
    </form>
  );
}
