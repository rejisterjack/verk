"use client";

import { Button, Input, Label, TextField } from "@heroui/react";
import { useState } from "react";

import { updateProfileAction } from "@/lib/actions/profile";

const fieldInput = "!h-10 !min-h-10 !px-3 !py-0 !text-sm leading-none";

export function ProfileForm({ name, email }: { name: string; email: string }) {
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  return (
    <form
      className="space-y-3"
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
      <TextField isRequired defaultValue={name} name="name">
        <Label className="text-muted">Name</Label>
        <Input className={fieldInput} maxLength={100} />
      </TextField>
      <TextField isRequired defaultValue={email} name="email">
        <Label className="text-muted">Email</Label>
        <Input className={fieldInput} type="email" />
      </TextField>
      <TextField autoComplete="current-password" name="password">
        <Label className="text-muted">Current password</Label>
        <Input
          className={fieldInput}
          placeholder="Required only when the email changes"
          type="password"
        />
      </TextField>
      {error ? <p className="text-danger text-sm">{error}</p> : null}
      {message ? <p className="text-sm">{message}</p> : null}
      <Button isDisabled={pending} type="submit">
        {pending ? "Saving…" : "Save profile"}
      </Button>
    </form>
  );
}
