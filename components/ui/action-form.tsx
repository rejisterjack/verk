"use client";

import type { ComponentProps, ReactNode } from "react";

import { Form, toast } from "@heroui/react";
import { useState } from "react";

import { describeError } from "@/lib/api-fetch";
import { isFormFailure } from "@/lib/form-result";

type Props = Omit<ComponentProps<typeof Form>, "action" | "children"> & {
  /** The server action this form submits to. */
  action: (formData: FormData) => Promise<unknown> | void;
  children: ReactNode;
  /** Toast shown once the action succeeds (including when it redirects). */
  successMessage?: ReactNode;
  /** Runs on success, including when the action redirected. */
  onSuccess?: () => void;
  /** Lead-in for the inline message when the action throws. */
  errorTitle?: string;
};

/** Server actions redirect by throwing; that is how they navigate, not a failure. */
function isRedirect(error: unknown) {
  return (
    typeof error === "object" &&
    error !== null &&
    "digest" in error &&
    typeof error.digest === "string" &&
    error.digest.startsWith("NEXT_REDIRECT")
  );
}

/**
 * A form around a server action that reports how the submission went:
 *
 * - pending: any `SubmitButton` inside shows its working state
 * - success: a toast, plus the redirect the action performs, if any
 * - failure: an inline alert under the fields; what was typed stays typed
 *
 * Without this, an action that throws lands the whole page in the error
 * boundary and the form is lost.
 */
export function ActionForm({
  action,
  children,
  successMessage,
  onSuccess,
  errorTitle = "Couldn't save.",
  ...props
}: Props) {
  const [failure, setFailure] = useState<string | null>(null);

  async function run(formData: FormData) {
    setFailure(null);

    try {
      const result = await action(formData);

      // An expected failure (validation, access, conflict) comes back as a value.
      if (isFormFailure(result)) {
        setFailure(result.error.message);

        return;
      }

      if (successMessage) toast.success(successMessage);
      onSuccess?.();
    } catch (cause) {
      if (isRedirect(cause)) {
        if (successMessage) toast.success(successMessage);
        onSuccess?.();

        return;
      }
      setFailure(describeError(cause));
    }
  }

  return (
    <Form {...props} action={run}>
      {children}
      {failure ? (
        <p className="w-full text-[12px] text-danger" role="alert">
          {errorTitle} {failure}
        </p>
      ) : null}
    </Form>
  );
}
