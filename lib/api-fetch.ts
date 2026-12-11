/**
 * Client-side request helper behind TanStack Query's `queryFn` and
 * `mutationFn`. It turns every non-2xx response into an `ApiError` carrying the
 * API's own message, so a state view can show a sentence instead of a status.
 */

export class ApiError extends Error {
  /** HTTP status of the response. */
  readonly status: number;
  /** The API's machine-readable code, when it sent one. */
  readonly code: string | undefined;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

function statusMessage(status: number) {
  if (status === 401) return "You need to sign in again.";
  if (status === 403) return "You don't have access to do that.";
  if (status === 404)
    return "This isn't here anymore. It may have been deleted.";
  if (status === 409) {
    return "Someone else changed this first. Review it and try again.";
  }
  if (status === 413) return "That's too large to send.";
  if (status === 429) return "Too many requests. Wait a moment and try again.";
  if (status >= 500) return "Something went wrong on our side. Try again.";

  return "The request didn't go through.";
}

/** Server errors reach the browser as a placeholder that hides the real text. */
const PLACEHOLDER = /omitted in production/i;

/**
 * One plain sentence for anything that was thrown — what a state view puts on
 * screen. A placeholder from the server becomes a general apology plus the
 * error id, which is what matches the server log.
 */
export function describeError(error: unknown): string {
  if (error instanceof ApiError) {
    return error.message.trim() || statusMessage(error.status);
  }
  if (error instanceof TypeError) {
    return "Couldn't reach the server. Check your connection and try again.";
  }
  if (error instanceof Error) {
    const digest =
      "digest" in error && typeof error.digest === "string"
        ? error.digest
        : undefined;

    if (PLACEHOLDER.test(error.message)) {
      return `Something went wrong on our side.${
        digest ? ` Error ID: ${digest}.` : ""
      }`;
    }

    const message = error.message.trim();

    return message
      ? message.length > 200
        ? `${message.slice(0, 200)}…`
        : message
      : "Something went wrong.";
  }

  return "Something went wrong.";
}

type JsonInit = Omit<RequestInit, "body" | "headers"> & {
  headers?: Record<string, string>;
  /** Sent as a JSON body. */
  json?: unknown;
};

/** `fetch` for same-origin JSON APIs. Throws an `ApiError` when the call fails. */
export async function apiFetch<T>(
  path: string,
  init: JsonInit = {},
): Promise<T> {
  const { json, headers, ...rest } = init;
  const response = await fetch(path, {
    credentials: "same-origin",
    ...rest,
    ...(json === undefined
      ? { headers }
      : {
          headers: { "Content-Type": "application/json", ...headers },
          body: JSON.stringify(json),
        }),
  });

  const text = await response.text();
  let payload: unknown;

  try {
    payload = text ? JSON.parse(text) : undefined;
  } catch {
    payload = undefined;
  }

  if (!response.ok) {
    const body =
      payload && typeof payload === "object"
        ? (payload as { error?: unknown; code?: unknown })
        : {};
    const message =
      typeof body.error === "string" && body.error.trim()
        ? body.error
        : statusMessage(response.status);

    throw new ApiError(
      message,
      response.status,
      typeof body.code === "string" ? body.code : undefined,
    );
  }

  return payload as T;
}
