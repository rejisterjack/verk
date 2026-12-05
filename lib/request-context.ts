import { AsyncLocalStorage } from "node:async_hooks";

/** Header used to carry a request id from the client to the server and back. */
export const REQUEST_ID_HEADER = "x-request-id";

/** Ids that should follow work wherever it goes: a request, a worker, a job, an event. */
export type LogContext = {
  requestId?: string;
  workerId?: string;
  jobId?: string;
  eventId?: string;
};

const storage = new AsyncLocalStorage<LogContext>();

/** Run `fn` with `context` merged over whatever context is already active. */
export function runWithContext<T>(context: LogContext, fn: () => T): T {
  return storage.run({ ...storage.getStore(), ...context }, fn);
}

/** The ids active for the current async work, if any. */
export function getLogContext(): LogContext {
  return storage.getStore() ?? {};
}

/** A fresh id. Uses Web Crypto so this module loads in the Node and Edge runtimes alike. */
export function newRequestId(): string {
  return crypto.randomUUID();
}

const REQUEST_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{7,127}$/;

/**
 * Keep an incoming id only when it is short and plain, so a hostile value cannot forge a
 * misleading id or slip control characters into a log line.
 */
export function sanitizeRequestId(
  value: string | null | undefined,
): string | undefined {
  const candidate = value?.trim();

  return candidate && REQUEST_ID_PATTERN.test(candidate)
    ? candidate
    : undefined;
}
