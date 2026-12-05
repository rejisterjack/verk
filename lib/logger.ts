import { getLogContext, type LogContext } from "@/lib/request-context";

export type LogLevel = "debug" | "info" | "warn" | "error";
export type LogFields = Record<string, unknown>;

const LEVELS: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};
const CONTEXT_KEYS: (keyof LogContext)[] = [
  "requestId",
  "workerId",
  "jobId",
  "eventId",
];
const SENSITIVE_KEY =
  /secret|token|password|passwd|authorization|cookie|api[-_]?key|credential|private[-_]?key|keyhash/i;
const MAX_STRING = 2000;
const MAX_ARRAY = 50;
const MAX_DEPTH = 5;

function serializeError(error: Error) {
  return {
    name: error.name,
    message: error.message,
    stack: error.stack?.split("\n").slice(0, 10).join("\n"),
  };
}

/** Make any value safe to put on one JSON line: no secrets, no cycles, bounded size. */
export function sanitizeValue(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value;
  if (value instanceof Date) return value.toISOString();
  if (value instanceof Error) return serializeError(value);
  if (ArrayBuffer.isView(value)) return `[bytes:${value.byteLength}]`;
  if (depth >= MAX_DEPTH) return "[depth]";
  if (Array.isArray(value)) {
    return value
      .slice(0, MAX_ARRAY)
      .map((item) => sanitizeValue(item, depth + 1));
  }
  if (typeof value === "object") {
    const proto = Object.getPrototypeOf(value);

    if (proto !== Object.prototype && proto !== null) return String(value);
    const out: Record<string, unknown> = {};

    for (const [key, item] of Object.entries(value)) {
      out[key] = SENSITIVE_KEY.test(key)
        ? "[redacted]"
        : sanitizeValue(item, depth + 1);
    }

    return out;
  }
  if (typeof value === "string") {
    return value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}…` : value;
  }
  if (typeof value === "bigint" || typeof value === "symbol") {
    return String(value);
  }
  if (typeof value === "function") return "[function]";

  return value;
}

function minLevel(): LogLevel {
  const configured = process.env.LOG_LEVEL;

  return configured && configured in LEVELS ? (configured as LogLevel) : "info";
}

/**
 * Log lines are noise in a unit test run unless `LOG_LEVEL` asks for them; the suite's
 * partial database mocks would otherwise fill the output with "handler failed" traces.
 * Run `LOG_LEVEL=debug npx vitest run <file>` to see them while debugging.
 */
function mutedForTests() {
  return process.env.NODE_ENV === "test" && !process.env.LOG_LEVEL;
}

export function shouldLog(level: LogLevel): boolean {
  if (mutedForTests()) return false;

  return LEVELS[level] >= LEVELS[minLevel()];
}

/** One JSON object per line, ids first, fields next, so a log store can index them. */
export function formatLogLine(
  level: LogLevel,
  event: string,
  fields: LogFields = {},
  error?: unknown,
): string {
  const context = getLogContext();
  const line: Record<string, unknown> = {
    level,
    time: new Date().toISOString(),
    event,
  };

  for (const key of CONTEXT_KEYS) {
    if (context[key]) line[key] = context[key];
  }
  Object.assign(line, sanitizeValue(fields) as LogFields);
  if (error !== undefined) line.error = sanitizeValue(error);

  return JSON.stringify(line);
}

function write(
  level: LogLevel,
  event: string,
  fields?: LogFields,
  error?: unknown,
) {
  if (!shouldLog(level)) return;

  // A pre-serialized string through console keeps this module free of Node-only streams,
  // so it can be bundled into any runtime (proxy, route handlers, instrumentation).
  const line = formatLogLine(level, event, fields, error);

  /* eslint-disable no-console -- this is the one place that writes logs */
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else if (level === "info") console.info(line);
  else console.debug(line);
  /* eslint-enable no-console */
}

/**
 * Structured logger for everything that runs outside a request: jobs, event handlers,
 * startup checks and unhandled errors. Set `LOG_LEVEL` to `debug` to see handler traces.
 */
export const logger = {
  debug: (event: string, fields?: LogFields) => write("debug", event, fields),
  info: (event: string, fields?: LogFields) => write("info", event, fields),
  warn: (event: string, fields?: LogFields, error?: unknown) =>
    write("warn", event, fields, error),
  error: (event: string, fields?: LogFields, error?: unknown) =>
    write("error", event, fields, error),
};
