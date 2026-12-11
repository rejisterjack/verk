/**
 * The result a server action returns when a submission can't be accepted.
 *
 * Expected failures (validation, permissions, conflicts) come back as values
 * so their reason reaches the browser. Thrown server-action errors are masked
 * in production, which would turn "name can't be empty" into a generic
 * apology and an error id.
 *
 * This module is isomorphic: the client wrapper that reads the result imports
 * it, so it must stay free of server-only imports.
 */
export type FormFailure = { error: { message: string } };

export function isFormFailure(value: unknown): value is FormFailure {
  return (
    typeof value === "object" &&
    value !== null &&
    "error" in value &&
    typeof (value as { error: unknown }).error === "object" &&
    (value as { error: unknown }).error !== null &&
    typeof (value as { error: { message?: unknown } }).error.message ===
      "string"
  );
}

type IssueLike = {
  path: Array<PropertyKey>;
  code: string;
  message: string;
  minimum?: unknown;
};

/** Turns schema issues into one sentence a person can act on. */
export function validationMessage(issues: IssueLike[]): string {
  const parts = issues.slice(0, 3).map((issue) => {
    const field = issue.path.map(String).join(" ");
    const subject = field
      ? field.charAt(0).toUpperCase() + field.slice(1)
      : "This";

    switch (issue.code) {
      case "too_small":
        return issue.minimum === 1
          ? `${subject} can't be empty.`
          : `${subject} is too short.`;
      case "too_big":
        return `${subject} is too long.`;
      case "invalid_type":
        return `${subject} is required.`;
      default:
        return `${subject} isn't valid.`;
    }
  });

  return parts.join(" ");
}
