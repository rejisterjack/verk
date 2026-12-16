"use client";

import { Button, FieldError, Input, Label, TextField } from "@heroui/react";
import NextLink from "next/link";
import { useState } from "react";

import {
  completePasswordResetAction,
  requestPasswordResetAction,
} from "@/lib/actions/password-reset";
import { VerkIcon } from "@/components/verk-logo";

export function ForgotPasswordForm() {
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  return (
    <div className="mx-auto w-full max-w-[420px]">
      <div className="rounded-xl border border-separator bg-overlay p-6 shadow-xl sm:p-8">
        <VerkIcon glow={false} size={44} />
        <div className="mt-5">
          <h1 className="font-display text-3xl font-semibold tracking-tight text-foreground">
            Reset your password
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-muted">
            Remembered it?{" "}
            <NextLink className="text-accent underline" href="/login">
              Log in
            </NextLink>
          </p>
        </div>
        <form
          className="mt-6 flex flex-col gap-4"
          onSubmit={async (event) => {
            event.preventDefault();
            setPending(true);
            setError(null);
            setMessage(null);

            try {
              const result = await requestPasswordResetAction(
                new FormData(event.currentTarget),
              );

              if (result && "error" in result && result.error) {
                setError(result.error);
              }
              if (result && "message" in result && result.message) {
                setMessage(result.message);
              }
            } catch {
              setError(
                "We could not send email right now. Try again once email is configured.",
              );
            }

            setPending(false);
          }}
        >
          <TextField isRequired name="email" type="email">
            <Label>Email</Label>
            <Input placeholder="you@company.com" />
            <FieldError />
          </TextField>
          {error ? <p className="text-danger text-sm">{error}</p> : null}
          {message ? (
            <p className="text-sm text-foreground">{message}</p>
          ) : null}
          <Button className="h-11 w-full" isDisabled={pending} type="submit">
            {pending ? "Sending…" : "Send reset link"}
          </Button>
        </form>
      </div>
    </div>
  );
}

export function SetPasswordForm({ token }: { token: string }) {
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [pending, setPending] = useState(false);

  return (
    <div className="mx-auto w-full max-w-[420px]">
      <div className="rounded-xl border border-separator bg-overlay p-6 shadow-xl sm:p-8">
        <VerkIcon glow={false} size={44} />
        <div className="mt-5">
          <h1 className="font-display text-3xl font-semibold tracking-tight text-foreground">
            Choose a new password
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-muted">
            Enter a new password of at least 8 characters.
          </p>
        </div>
        {done ? (
          <div className="mt-6 space-y-4">
            <p className="rounded-md border border-success/30 bg-success-soft px-3 py-2 text-sm text-success-soft-foreground">
              Password updated. You can now log in with your new password.
            </p>
            <NextLink
              className="inline-flex h-11 w-full items-center justify-center rounded-md bg-accent px-4 text-sm font-semibold text-accent-foreground transition-opacity hover:opacity-95"
              href="/login"
            >
              Log in
            </NextLink>
          </div>
        ) : (
          <form
            className="mt-6 flex flex-col gap-4"
            onSubmit={async (event) => {
              event.preventDefault();
              setPending(true);
              setError(null);
              const data = new FormData(event.currentTarget);

              data.set("token", token);
              const result = await completePasswordResetAction(data);

              if (result && "error" in result && result.error)
                setError(result.error);
              if (result && "ok" in result && result.ok) setDone(true);
              setPending(false);
            }}
          >
            <TextField isRequired minLength={8} name="password" type="password">
              <Label>New password</Label>
              <Input placeholder="At least 8 characters" />
              <FieldError />
            </TextField>
            {error ? <p className="text-danger text-sm">{error}</p> : null}
            <Button className="h-11 w-full" isDisabled={pending} type="submit">
              {pending ? "Saving…" : "Update password"}
            </Button>
          </form>
        )}
      </div>
    </div>
  );
}
