import { ZodError } from "zod";

import { logger } from "@/lib/logger";
import { AuthError } from "@/lib/errors";
import { type FormFailure, validationMessage } from "@/lib/form-result";

/** A redirect is how an action navigates after succeeding; never a failure. */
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
 * Converts what a server action caught into a result it can return, so the
 * reason reaches the form instead of the error boundary:
 *
 *   try { … } catch (error) { return formFailure(error); }
 *
 * Anything unexpected is logged with its request id and reaches the browser as
 * a plain apology; the details stay on the server.
 */
export function formFailure(error: unknown): FormFailure {
  if (isRedirect(error)) throw error;

  if (error instanceof ZodError) {
    return { error: { message: validationMessage(error.issues) } };
  }

  if (error instanceof AuthError) {
    return { error: { message: error.message } };
  }

  logger.error("form.unexpected_error", {}, error);

  return {
    error: { message: "Something went wrong on our side. Try again." },
  };
}
