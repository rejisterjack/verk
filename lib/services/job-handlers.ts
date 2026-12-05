/**
 * Registry for background job kinds. `enqueueJob` validates a kind against it, and the
 * worker runs whatever handler is registered — so a new job type is one registration
 * call in its own module, never another branch in the worker. Handlers must be safe to
 * run again after a partial completion: the queue retries on lease loss and failure.
 */

export type JobHandlerContext = {
  id: string;
  teamId: string | null;
  payload: Record<string, unknown>;
  attempts: number;
};

export type JobHandler = (context: JobHandlerContext) => Promise<void>;

const handlers = new Map<string, JobHandler>();

/** Register the handler for a job kind. A later registration replaces an earlier one. */
export function registerJobHandler(kind: string, handler: JobHandler) {
  handlers.set(kind, handler);
}

export function getJobHandler(kind: string): JobHandler | undefined {
  return handlers.get(kind);
}

/** Every kind with a handler, sorted — what diagnostics and validation look at. */
export function knownJobKinds(): string[] {
  return [...handlers.keys()].sort();
}

/** Test hook: forget every registered handler. */
export function resetJobHandlers() {
  handlers.clear();
}
