import { commonError, message } from "./localization";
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
  milestoneId?: string | null;
  parentId?: string | null;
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

// Only product copy crosses the presentation boundary.
function messageFor(status: number, body: ApiErrorShape) {
  if (body.error?.startsWith("Complete these fields first: ")) {
    const fields = body.error.slice("Complete these fields first: ".length).split(", ");
    const allowed = ["priority", "assignee", "project", "estimate", "label", "dueDate", "description"];
    if (fields.length <= allowed.length && fields.every((field) => allowed.includes(field))) {
      const translated = fields.map((field) =>
        message(
          field,
          ["prioridad", "responsable", "proyecto", "estimación", "etiqueta", "fecha límite", "descripción"][
            allowed.indexOf(field)
          ],
          ["الأولوية", "المسؤول", "المشروع", "التقدير", "التصنيف", "الموعد النهائي", "الوصف"][
            allowed.indexOf(field)
          ],
        ),
      );
      return (
        message("Complete these fields first — ", "Completa estos campos — ", "أكمل الحقول التالية — ") +
        translated.join(", ")
      );
    }
  }
  switch (body.error) {
    case "Two-factor authentication code required":
      return message(
        "Enter the code from your authenticator app.",
        "Introduce el código de tu aplicación de autenticación.",
        "أدخل الرمز من تطبيق المصادقة.",
      );
    case "Invalid two-factor code":
      return message(
        "Check your code and try again.",
        "Comprueba el código e inténtalo de nuevo.",
        "تحقق من الرمز وحاول مرة أخرى.",
      );
    case "Two-factor code was already used":
      return message(
        "Wait for the next code and try again.",
        "Espera al siguiente código.",
        "انتظر الرمز التالي وحاول مرة أخرى.",
      );
    case "Invalid credentials":
    case "Invalid email or password":
      return message(
        "Check your email and password and try again.",
        "Revisa el correo y la contraseña.",
        "تحقق من البريد الإلكتروني وكلمة المرور.",
      );
    case "An account with that email already exists":
      return message(
        "You already have an account. Sign in with this email.",
        "Ya existe una cuenta. Inicia sesión con este correo.",
        "لديك حساب بالفعل. سجّل الدخول بهذا البريد.",
      );
    case "Team slug already in use":
      return message(
        "That team URL is taken. Choose another.",
        "Elige otra dirección para el equipo.",
        "اختر عنوانًا آخر للفريق.",
      );
    case "Supply a complete unified diff with file paths and matching hunk ranges":
      return message(
        "Provide a complete unified diff, including file paths and line ranges.",
        "Incluye las rutas y los intervalos de líneas del diff unificado.",
        "أرفق الفروقات الموحدة مع مسارات الملفات ونطاقات الأسطر.",
      );
  }
  return commonError(status, body.currentRevision != null, statusMessage(status, body));
}
function statusMessage(status: number, body: ApiErrorShape) {
  switch (status) {
    case 400:
    case 422:
      return "Check the information you entered and try again.";
    case 401:
      return "Please sign in again to continue.";
    case 403:
      return "You don’t have permission to do that. Ask a team admin for access.";
    case 404:
      return "This item is no longer available.";
    case 409:
      return body.currentRevision != null
        ? "Someone else edited this item. Review the latest version before saving."
        : "An item with these details already exists.";
    case 413:
      return "That file is too large. Choose a smaller file.";
    case 429:
      return "Too many attempts. Wait a moment and try again.";
    default:
      return "Verk couldn’t complete this request. Please try again.";
  }
}

export function userMessage(
  error: unknown,
  fallback = message(
    "Something went wrong. Please try again.",
    "Algo salió mal. Inténtalo de nuevo.",
    "حدث خطأ. حاول مرة أخرى.",
  ),
) {
  return error instanceof VerkApiError ? error.message : fallback;
}

export class VerkApiError extends Error {
  needsCode: boolean;
  status: number;
  code: string;
  currentRevision?: number;

  retryAfterSeconds?: number;

  constructor(status: number, body: ApiErrorShape, retryAfter?: string | null) {
    super(messageFor(status, body));
    this.needsCode = status === 401 && body.error === "Two-factor authentication code required";
    this.status = status;
    this.code = body.code || "UNKNOWN";
    this.currentRevision = body.currentRevision;
    if (retryAfter && /^\d+$/.test(retryAfter)) this.retryAfterSeconds = Math.max(1, Number(retryAfter));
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
    throw new VerkApiError(resp.status, body, resp.headers.get("Retry-After"));
  }
  const ct = resp.headers.get("content-type") ?? "";
  if (ct.includes("application/json")) {
    return (await resp.json()) as T;
  }
  return (await resp.text()) as unknown as T;
}

/** Optional Tauri v2 IPC bridge — gracefully returns null when running in a normal browser. */
export async function invokeTauri<T>(cmd: string, args?: Record<string, unknown>): Promise<T | null> {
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
