"use client";

import type { JSX } from "react";

import { Button, Input, Label, TextField } from "@heroui/react";
import { useState, useTransition } from "react";

import { eraseAccountAction } from "@/lib/actions/privacy";

const compactInput = "!h-8 !min-h-8 !px-2.5 !py-0 !text-[13px] leading-none";

/** Account page: download your data, or erase the account. */
export function PrivacySettings({ hasPassword }: { hasPassword: boolean }) {
  const [pending, startTransition] = useTransition();
  const [open, setOpen] = useState(false);
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="space-y-3 text-[13px]">
      <p className="text-[12px] text-muted">
        Download a copy of everything Verk holds about you, or erase your
        account. Erasing removes your name, email, sign-in methods and keys;
        issues and comments you wrote stay for your team and show as
        &ldquo;Deleted user&rdquo;.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          className="text-[12px]"
          render={(props) => (
            // The anchor's content (children) arrives through the spread props.
            // eslint-disable-next-line jsx-a11y/anchor-has-content
            <a
              {...(props as unknown as JSX.IntrinsicElements["a"])}
              href="/api/account/export"
            />
          )}
          size="sm"
          variant="outline"
        >
          Download my data
        </Button>
        <Button
          className="text-[12px] text-danger"
          size="sm"
          variant="outline"
          onPress={() => setOpen((value) => !value)}
        >
          Erase my account…
        </Button>
      </div>
      {open ? (
        <div className="space-y-2 rounded-lg border border-danger/40 p-3">
          <p className="text-[12px] text-foreground">
            This cannot be undone.{" "}
            {hasPassword
              ? "Enter your password to confirm."
              : "Type your email address to confirm."}
          </p>
          <TextField
            autoComplete={hasPassword ? "current-password" : "off"}
            className="w-full"
            value={confirmation}
            onChange={setConfirmation}
          >
            <Label className="sr-only !text-[12px]">Confirm erase</Label>
            <Input
              className={compactInput}
              type={hasPassword ? "password" : "text"}
            />
          </TextField>
          <Button
            className="text-[12px] text-danger"
            isDisabled={pending || !confirmation}
            size="sm"
            variant="outline"
            onPress={() => {
              setError(null);
              startTransition(async () => {
                const result = await eraseAccountAction(confirmation);

                if (result && "error" in result) setError(result.error ?? null);
              });
            }}
          >
            {pending ? "Erasing…" : "Erase permanently"}
          </Button>
          {error ? (
            <p className="text-danger" role="alert">
              {error}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
