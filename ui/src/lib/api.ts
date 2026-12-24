export interface User {
  id: string;
  email: string;
  name: string | null;
}

export interface Team {
  id: string;
  name: string;
  slug: string;
  key: string;
  workspaceId: string;
  role: string;
  triageEnabled: boolean;
  cyclesEnabled: boolean;
  estimateScale: string;
}

export interface Issue {
  id: string;
  teamId: string;
  number: number;
  identifier: string;
  title: string;
  description: string;
  status: string;
  workflowStatusId: string | null;
  priority: string;
  priorityValue: number;
  priorityLabel: string;
  estimate: string;
  order: number;
  revision: number;
  assigneeId: string | null;
  projectId: string | null;
  cycleId: string | null;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  labels: Array<{ id: string; name: string; color: string }>;
}

export interface ApiErrorShape {
  error: string;
  code: string;
  currentRevision?: number;
}

export class VerkApiError extends Error {
  status: number;
  code: string;
  currentRevision?: number;

  constructor(status: number, body: ApiErrorShape) {
    super(body.error || `Request failed (${status})`);
    this.status = status;
    this.code = body.code || "UNKNOWN";
    this.currentRevision = body.currentRevision;
  }
}

export async function apiFetch<T>(
  path: string,
  init: RequestInit & { ifMatchRevision?: number } = {},
): Promise<T> {
  const { ifMatchRevision, headers, ...rest } = init;
  const h = new Headers(headers);
  if (!h.has("Content-Type") && rest.body && !(rest.body instanceof FormData)) {
    h.set("Content-Type", "application/json");
  }
  if (ifMatchRevision !== undefined) {
    h.set("If-Match", `"${ifMatchRevision}"`);
  }
  const resp = await fetch(path, {
    credentials: "include",
    headers: h,
    ...rest,
  });
  if (!resp.ok) {
    const body: ApiErrorShape = await resp
      .json()
      .catch(() => ({ error: resp.statusText, code: "HTTP_ERROR" }));
    throw new VerkApiError(resp.status, body);
  }
  const ct = resp.headers.get("content-type") ?? "";
  if (ct.includes("application/json")) {
    return (await resp.json()) as T;
  }
  return (await resp.text()) as unknown as T;
}

/** Optional Tauri v2 IPC bridge — gracefully returns null when running in a normal browser. */
export async function invokeTauri<T>(
  cmd: string,
  args?: Record<string, unknown>,
): Promise<T | null> {
  const internals = (
    window as unknown as {
      __TAURI_INTERNALS__?: {
        invoke: <R>(c: string, a?: Record<string, unknown>) => Promise<R>;
      };
    }
  ).__TAURI_INTERNALS__;
  if (!internals?.invoke) return null;
  return internals.invoke<T>(cmd, args);
}