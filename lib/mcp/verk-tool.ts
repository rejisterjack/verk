import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type {
  CallToolResult,
  ToolAnnotations,
} from "@modelcontextprotocol/sdk/types.js";

import { logger } from "@/lib/logger";
import { AuthError } from "@/lib/errors";
import { getLogContext, newRequestId } from "@/lib/request-context";

/**
 * Standards every MCP tool is held to, applied in one place.
 *
 * - Annotations: read-only, destructive and idempotent hints, so a host can
 *   warn before a dangerous call and batch safe ones.
 * - Results: compact JSON in `content`, plus the same object in
 *   `structuredContent` for hosts that parse it. Pretty-printing was costing
 *   tokens on every call.
 * - Failures: one shape, `{ error: { code, message, retryable } }`, with an
 *   `isError` flag. Agents branch on the code; free text gave them nothing.
 * - Correlation: a request id in `_meta` on every response.
 */

/** Tools that only read. Anything not listed here may write, and says so. */
const READ_ONLY = new Set(["search", "find_similar_issues", "proposal_status"]);

/** Tools that remove or hide something a person made. */
const DESTRUCTIVE = new Set([
  "archive_issue",
  "delete_comment",
  "remove_project_dependency",
]);

/** Calling again later may work. Anything else needs the agent to change something. */
const RETRYABLE_CODES = new Set([
  "RATE_LIMITED",
  "UNAVAILABLE",
  "TIMEOUT",
  "INTERNAL",
]);

type TextPart = { type: "text"; text: string };

type ToolRegistration = {
  title?: string;
  description?: string;
  annotations?: ToolAnnotations;
};

type ToolRunner = (args: unknown, extra: unknown) => unknown | Promise<unknown>;

type Envelope = {
  error: { code: string; message: string; retryable: boolean };
};

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Compact on purpose: indentation is tokens the agent pays for on every call. */
function textPart(value: unknown): TextPart {
  return { type: "text", text: JSON.stringify(value) };
}

/** Reads a code out of a message that arrived without one. */
export function codeFromMessage(message: string): string {
  if (/not found|no longer exists|unknown (status|resource)/i.test(message)) {
    return "NOT_FOUND";
  }
  if (/revision|conflict|changed (first|since)|stale/i.test(message)) {
    return "REVISION_CONFLICT";
  }
  if (
    /scope|permission|not allowed|forbidden|read-only|sign in/i.test(message)
  ) {
    return "FORBIDDEN";
  }
  if (/budget/i.test(message)) return "CONTEXT_BUDGET_EXCEEDED";
  if (/rate limit|too many requests/i.test(message)) return "RATE_LIMITED";
  if (/timed? ?out|unavailable|connection/i.test(message)) return "UNAVAILABLE";
  if (/required|invalid|must |can't|cannot|expected|unknown/i.test(message)) {
    return "VALIDATION";
  }

  return "TOOL_ERROR";
}

/** The one failure shape, for anything a tool threw. */
export function failure(error: unknown): CallToolResult {
  const message = error instanceof Error ? error.message : String(error);
  const thrown = isObject(error) ? error : undefined;
  const code =
    typeof thrown?.code === "string" && thrown.code
      ? thrown.code
      : codeFromMessage(message);
  const envelope: Envelope = {
    error: { code, message, retryable: RETRYABLE_CODES.has(code) },
  };

  return {
    isError: true,
    content: [textPart(envelope)],
    structuredContent: envelope,
  };
}

/**
 * Brings a tool's result up to standard without changing its meaning: JSON
 * text is minified and mirrored into `structuredContent`; a reported failure
 * gets the error envelope; anything else passes through untouched.
 */
export function standardizeResult(result: CallToolResult): CallToolResult {
  if (!result || !Array.isArray(result.content)) {
    return result ?? { content: [textPart({ ok: true })] };
  }

  const text = result.content.find((part) => part.type === "text");
  const raw = text && text.type === "text" ? text.text : undefined;
  const parsed = raw === undefined ? undefined : parseJson(raw);

  if (result.isError) {
    // A tool that already reported a structured failure keeps its code.
    const reported =
      isObject(parsed) && isObject(parsed.error) ? parsed.error : {};
    const message =
      typeof reported.message === "string"
        ? reported.message
        : (raw ?? "The tool failed.");
    const code =
      typeof reported.code === "string" && reported.code
        ? reported.code
        : codeFromMessage(message);
    const envelope: Envelope = {
      error: {
        code,
        message,
        retryable: reported.retryable === true || RETRYABLE_CODES.has(code),
      },
    };

    return {
      ...result,
      content: [textPart(envelope)],
      structuredContent: envelope,
    };
  }

  if (parsed === undefined) return result;

  return {
    ...result,
    content: [textPart(parsed)],
    // The protocol only allows an object here; arrays stay text-only.
    ...(isObject(parsed) ? { structuredContent: parsed } : {}),
  };
}

/** Hints for one tool. Explicit hints on the tool win over the rules below. */
export function annotationsFor(
  name: string,
  provided?: ToolAnnotations,
): ToolAnnotations {
  const readOnly =
    READ_ONLY.has(name) || name.startsWith("list_") || name.startsWith("get_");
  const destructive = DESTRUCTIVE.has(name);

  return {
    ...(provided ?? {}),
    readOnlyHint: provided?.readOnlyHint ?? readOnly,
    destructiveHint: provided?.destructiveHint ?? destructive,
    idempotentHint: provided?.idempotentHint ?? readOnly,
    // Reads never leave the workspace. Writes may call other systems, so they
    // are left unstated rather than guessed.
    ...(readOnly && provided?.openWorldHint === undefined
      ? { openWorldHint: false }
      : {}),
  };
}

/**
 * Wraps a server so every tool it registers is held to the standards above.
 * It is a pass-through for everything else, and the server keeps its type, so
 * no tool had to change.
 */
export function withToolStandards(server: McpServer): McpServer {
  return new Proxy(server, {
    get(target, property) {
      // Bound to the real server, never the proxy: SDK internals may use it.
      const value = Reflect.get(target, property);

      if (typeof value !== "function") return value;
      if (property !== "registerTool") return value.bind(target);

      // The SDK types a registration inline; this is the one untyped call. It
      // stays bound to the real server, where the registry lives.
      const register = value.bind(target) as (...args: unknown[]) => void;

      return (name: string, config: ToolRegistration, handler: ToolRunner) =>
        register(
          name,
          { ...config, annotations: annotationsFor(name, config.annotations) },
          async (args: unknown, extra: { requestId?: string | number }) => {
            const verkRequestId = getLogContext().requestId ?? newRequestId();
            const meta = {
              requestId: String(extra?.requestId ?? verkRequestId),
              verkRequestId,
            };

            try {
              const result = standardizeResult(
                (await handler(args, extra)) as CallToolResult,
              );

              return { ...result, _meta: { ...result._meta, ...meta } };
            } catch (error) {
              // A refused call is an expected outcome; anything else is a bug.
              if (!(error instanceof AuthError)) {
                logger.error(
                  "mcp.tool.failed",
                  { tool: name, requestId: verkRequestId },
                  error,
                );
              }

              return { ...failure(error), _meta: meta };
            }
          },
        );
    },
  });
}
