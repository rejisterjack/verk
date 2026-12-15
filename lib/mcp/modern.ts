import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

import {
  CallToolRequestSchema,
  CompleteRequestSchema,
  GetPromptRequestSchema,
  ListPromptsRequestSchema,
  ListResourceTemplatesRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";

import { logger } from "@/lib/logger";
import {
  CACHE,
  ERROR_CODE,
  META,
  MODERN_PROTOCOL_VERSION,
  SERVER_INFO,
  isModernVersion,
  supportedVersions,
} from "@/lib/mcp/protocol";
import {
  isFixedResource,
  isTemplateResource,
  parseShape,
  promptArguments,
  promptCompleter,
  schemaJson,
  templateCompleter,
  type McpRegistry,
  type RegisteredTool,
} from "@/lib/mcp/registry";
import { AGENT_INSTRUCTIONS } from "@/lib/mcp/verk-tool";

/**
 * The modern MCP revision (2026-07-28) over Streamable HTTP, served from the
 * same registered tools, resources and prompts the SDK serves to legacy
 * clients (ADR 0012). No handshake: every request carries its protocol version
 * and the client's capabilities in `_meta`, and is validated on its own.
 *
 * Order of refusals, each with the status and code the revision asks for:
 *
 * 1. `Accept` without both content types → 406.
 * 2. Not a JSON-RPC request (or a null id) → 400, `-32600`.
 * 3. A notification → 202, nothing to say.
 * 4. A mirrored header missing, or disagreeing with the body → 400, `-32020`.
 * 5. `_meta` without its two required fields → 400, `-32602`.
 * 6. A protocol version this endpoint does not serve → 400, `-32022`, naming
 *    the ones it does, so a client can pick one and retry.
 * 7. A method this server does not implement → 404, `-32601`.
 *
 * Every result then carries `resultType: "complete"` and the server's identity
 * in `_meta`; list results say how long a client may keep them.
 */

export type JsonRpcId = string | number;

type JsonRpcRequest = {
  jsonrpc: "2.0";
  id: JsonRpcId;
  method: string;
  params: Record<string, unknown>;
};

/** What the route needs to answer one request: status, a body (or none), and headers. */
export type ModernReply = {
  status: number;
  body: string | null;
};

/** The request headers, as `Headers` or any object with its `get`. */
export type HeadersLike = { get(name: string): string | null };

export type ModernInput = {
  /** The parsed request body. */
  message: unknown;
  headers: HeadersLike;
  registry: McpRegistry;
  /** What `tools/list` holds: the toolset and the flags that filter it. */
  listKey: string;
  /** The guide for the model; the server's own when omitted. */
  instructions?: string;
};

type Refusal = {
  code: number;
  message: string;
  data?: Record<string, unknown>;
};

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function reply(status: number, payload: unknown): ModernReply {
  return { status, body: JSON.stringify(payload) };
}

function refusal(
  status: number,
  id: JsonRpcId | null,
  refused: Refusal,
): ModernReply {
  return reply(status, {
    jsonrpc: "2.0",
    id,
    error: {
      code: refused.code,
      message: refused.message,
      ...(refused.data ? { data: refused.data } : {}),
    },
  });
}

/** A completed result: the revision's two additions, then the server's identity. */
function completed(id: JsonRpcId, value: Record<string, unknown>): ModernReply {
  const meta = isRecord(value._meta) ? value._meta : {};

  return reply(200, {
    jsonrpc: "2.0",
    id,
    result: {
      ...value,
      resultType: "complete",
      _meta: { ...meta, [META.serverInfo]: SERVER_INFO },
    },
  });
}

/** A tool failure the model can act on: the one envelope, in both result forms. */
function toolFailure(
  code: string,
  message: string,
  retryable = false,
): CallToolResult {
  const envelope = { error: { code, message, retryable } };

  return {
    isError: true,
    content: [{ type: "text", text: JSON.stringify(envelope) }],
    structuredContent: envelope,
  };
}

/** A header value: itself, or its Base64 form when the client had to encode it. */
export function decodeHeaderValue(value: string): string {
  const encoded = /^=\?base64\?(.+)\?=$/.exec(value);

  return encoded ? Buffer.from(encoded[1]!, "base64").toString("utf8") : value;
}

/** The request as JSON-RPC, or the reason it is not one. */
function asRequest(value: unknown) {
  if (
    !isRecord(value) ||
    value.jsonrpc !== "2.0" ||
    typeof value.method !== "string"
  ) {
    return {
      ok: false as const,
      message: "Invalid Request: expected a JSON-RPC 2.0 request",
    };
  }

  const id = value.id;

  if (id === null) {
    return {
      ok: false as const,
      message: "Invalid Request: id must not be null",
    };
  }

  if (
    id !== undefined &&
    !(
      typeof id === "string" ||
      (typeof id === "number" && Number.isInteger(id))
    )
  ) {
    return {
      ok: false as const,
      message: "Invalid Request: id must be a string or an integer",
    };
  }

  const params = value.params ?? {};

  if (!isRecord(params)) {
    return {
      ok: false as const,
      message: "Invalid Request: params must be an object",
    };
  }

  return { ok: true as const, id, method: value.method, params };
}

/** Whether a request speaks the modern revision: it names that version, or mirrors a method header. */
export function isModernMessage(
  message: unknown,
  headers: HeadersLike,
): boolean {
  if (!isRecord(message)) return false;

  if (message.method === "initialize") return false;

  const meta = isRecord(message.params) ? message.params._meta : undefined;

  return (
    (isRecord(meta) && isModernVersion(meta[META.protocolVersion])) ||
    isModernVersion(headers.get("mcp-protocol-version")) ||
    headers.get("mcp-method") !== null
  );
}

/** Methods the revision removed, or this server does not offer, and why. */
const NOT_OFFERED: Record<string, string> = {
  initialize:
    "this endpoint speaks 2026-07-28 without a handshake; send requests with their _meta instead",
  ping: "removed in protocol revision 2026-07-28",
  "logging/setLevel": "removed in protocol revision 2026-07-28",
  "resources/subscribe":
    "replaced by subscriptions/listen, which this server does not offer; list or read again instead",
  "resources/unsubscribe":
    "replaced by subscriptions/listen, which this server does not offer",
  "subscriptions/listen":
    "this server runs without long-lived streams; list again when a fresh list is needed",
};

/** The methods in this revision that carry a name or a URI the `Mcp-Name` header mirrors. */
const NAMED_METHODS: Record<string, "name" | "uri"> = {
  "tools/call": "name",
  "resources/read": "uri",
  "prompts/get": "name",
};

/** What a handler is handed beside its arguments: the same shape the SDK gives it. */
function extraFor(message: JsonRpcRequest) {
  const meta = isRecord(message.params._meta) ? message.params._meta : {};

  return {
    requestId: message.id,
    sessionId: undefined,
    signal: new AbortController().signal,
    _meta: meta,
    sendNotification: async () => undefined,
    sendRequest: async () => {
      throw new Error("This server makes no requests of its client");
    },
  };
}

const mismatch = (detail: string): Refusal => ({
  code: ERROR_CODE.HEADER_MISMATCH,
  message: `Header mismatch: ${detail}`,
});

/**
 * The mirrored headers (MCP-Protocol-Version, Mcp-Method, Mcp-Name) against the
 * body, and the two `_meta` fields every request must carry.
 */
function validateHeaders(
  message: JsonRpcRequest,
  headers: HeadersLike,
): Refusal | null {
  const versionHeader = headers.get("mcp-protocol-version");

  if (versionHeader === null)
    return mismatch("Missing required header MCP-Protocol-Version");

  const meta = isRecord(message.params._meta) ? message.params._meta : {};
  const bodyVersion = meta[META.protocolVersion];

  if (
    typeof bodyVersion !== "string" ||
    !isRecord(meta[META.clientCapabilities])
  ) {
    return {
      code: ERROR_CODE.INVALID_PARAMS,
      message: `Invalid params: _meta must include ${META.protocolVersion} (a string) and ${META.clientCapabilities} (an object)`,
    };
  }

  if (versionHeader !== bodyVersion) {
    return mismatch(
      `MCP-Protocol-Version header value '${versionHeader}' does not match body value '${bodyVersion}'`,
    );
  }

  const methodHeader = headers.get("mcp-method");

  if (methodHeader === null)
    return mismatch("Missing required header Mcp-Method");

  if (decodeHeaderValue(methodHeader) !== message.method) {
    return mismatch(
      `Mcp-Method header value '${methodHeader}' does not match body value '${message.method}'`,
    );
  }

  const named = NAMED_METHODS[message.method];

  if (named) {
    const expected = message.params[named];
    const nameHeader = headers.get("mcp-name");

    if (nameHeader === null)
      return mismatch(`Missing required header Mcp-Name for ${message.method}`);

    if (
      typeof expected !== "string" ||
      decodeHeaderValue(nameHeader) !== expected
    ) {
      return mismatch(
        `Mcp-Name header value '${nameHeader}' does not match body value '${String(expected)}'`,
      );
    }
  }

  return null;
}

/** One request, one answer. */
export async function handleModern(input: ModernInput): Promise<ModernReply> {
  const accept = input.headers.get("accept") ?? "";

  if (
    !accept.includes("application/json") ||
    !accept.includes("text/event-stream")
  ) {
    return refusal(406, null, {
      code: -32000,
      message:
        "Not Acceptable: Client must accept both application/json and text/event-stream",
    });
  }

  const request = asRequest(input.message);

  if (!request.ok) {
    return refusal(400, null, {
      code: ERROR_CODE.INVALID_REQUEST,
      message: request.message,
    });
  }

  // Nothing is expected back for a notification, and nothing is done with one.
  if (request.id === undefined) return { status: 202, body: null };

  const message: JsonRpcRequest = {
    jsonrpc: "2.0",
    id: request.id,
    method: request.method,
    params: request.params,
  };

  const refused = validateHeaders(message, input.headers);

  if (refused) return refusal(400, message.id, refused);

  const version = (message.params._meta as Record<string, unknown>)[
    META.protocolVersion
  ];

  if (version !== MODERN_PROTOCOL_VERSION) {
    return refusal(400, message.id, {
      code: ERROR_CODE.UNSUPPORTED_PROTOCOL_VERSION,
      message: `Unsupported protocol version: ${String(version)}`,
      data: { supported: supportedVersions(), requested: version },
    });
  }

  try {
    return await dispatch(message, input);
  } catch (error) {
    logger.error("mcp.modern.failed", { method: message.method }, error);

    return refusal(500, message.id, {
      code: ERROR_CODE.INTERNAL_ERROR,
      message: "Internal error",
    });
  }
}

async function dispatch(
  message: JsonRpcRequest,
  input: ModernInput,
): Promise<ModernReply> {
  const { registry } = input;

  switch (message.method) {
    case "server/discover":
      return completed(message.id, {
        supportedVersions: supportedVersions(),
        capabilities: {
          ...(registry.tools.size ? { tools: {} } : {}),
          ...(registry.resources.length ? { resources: {} } : {}),
          ...(registry.prompts.size ? { prompts: {}, completions: {} } : {}),
        },
        instructions: input.instructions ?? AGENT_INSTRUCTIONS,
        ttlMs: CACHE.LIST_TTL_MS,
        cacheScope: "public",
      });
    case "tools/list": {
      const parsed = ListToolsRequestSchema.safeParse(message);

      if (!parsed.success) {
        return refusal(400, message.id, {
          code: ERROR_CODE.INVALID_PARAMS,
          message: `Invalid params: ${parsed.error.message}`,
        });
      }

      if (parsed.data.params?.cursor) {
        return refusal(400, message.id, {
          code: ERROR_CODE.INVALID_PARAMS,
          message: "Invalid cursor: this server answers tools/list in one page",
        });
      }

      return completed(message.id, {
        tools: toolList(input),
        ttlMs: CACHE.LIST_TTL_MS,
        cacheScope: "public",
      });
    }
    case "tools/call":
      return callTool(message, input);
    case "resources/list": {
      const parsed = ListResourcesRequestSchema.safeParse(message);

      if (!parsed.success) return invalidParams(message, parsed.error.message);

      return completed(message.id, {
        resources: registry.resources
          .filter((entry) => entry.kind === "resource")
          .map((entry) => ({
            uri: entry.uri,
            name: entry.name,
            ...entry.config,
          })),
        ttlMs: CACHE.LIST_TTL_MS,
        cacheScope: "public",
      });
    }
    case "resources/templates/list": {
      const parsed = ListResourceTemplatesRequestSchema.safeParse(message);

      if (!parsed.success) return invalidParams(message, parsed.error.message);

      return completed(message.id, {
        resourceTemplates: registry.resources
          .filter((entry) => entry.kind === "template")
          .map((entry) => ({
            name: entry.name,
            uriTemplate: entry.pattern,
            ...entry.config,
          })),
        ttlMs: CACHE.LIST_TTL_MS,
        cacheScope: "public",
      });
    }
    case "resources/read":
      return readResource(message, input);
    case "prompts/list": {
      const parsed = ListPromptsRequestSchema.safeParse(message);

      if (!parsed.success) return invalidParams(message, parsed.error.message);

      return completed(message.id, {
        prompts: [...registry.prompts.values()].map((prompt) => ({
          name: prompt.name,
          title: prompt.config.title,
          description: prompt.config.description,
          arguments: promptArguments(prompt.config.argsSchema),
        })),
        ttlMs: CACHE.LIST_TTL_MS,
        cacheScope: "public",
      });
    }
    case "prompts/get":
      return getPrompt(message, input);
    case "completion/complete":
      return complete(message, input);
    default:
      return refusal(404, message.id, {
        code: ERROR_CODE.METHOD_NOT_FOUND,
        message: `Method not found: ${message.method}${
          NOT_OFFERED[message.method] ? ` (${NOT_OFFERED[message.method]})` : ""
        }`,
      });
  }
}

function invalidParams(message: JsonRpcRequest, detail: string): ModernReply {
  return refusal(400, message.id, {
    code: ERROR_CODE.INVALID_PARAMS,
    message: `Invalid params: ${detail}`,
  });
}

/** One tool's definition, as the SDK's list handler would present it. */
function toolJson(tool: RegisteredTool) {
  return {
    name: tool.name,
    title: tool.config.title,
    description: tool.config.description,
    inputSchema: schemaJson(tool.config.inputSchema, "input"),
    ...(tool.config.outputSchema
      ? { outputSchema: schemaJson(tool.config.outputSchema, "output") }
      : {}),
    ...(tool.config.annotations
      ? { annotations: tool.config.annotations }
      : {}),
  };
}

/**
 * The tool list, built once per surface (toolset and flags) per process: 73
 * schema conversions are worth doing once, and the answer never varies per
 * caller. The size check keeps a stale page from outliving a changed surface.
 */
const toolLists = new Map<string, unknown[]>();

function toolList(input: ModernInput): unknown[] {
  const cached = toolLists.get(input.listKey);

  if (cached && cached.length === input.registry.tools.size) return cached;

  const tools = [...input.registry.tools.values()].map(toolJson);

  toolLists.set(input.listKey, tools);

  return tools;
}

/** For tests and for a changed surface: forget every cached list. */
export function resetModernCaches(): void {
  toolLists.clear();
}

async function callTool(
  message: JsonRpcRequest,
  input: ModernInput,
): Promise<ModernReply> {
  const parsed = CallToolRequestSchema.safeParse(message);

  if (!parsed.success) return invalidParams(message, parsed.error.message);

  const { name, arguments: args } = parsed.data.params;
  const tool = input.registry.tools.get(name);

  // An unknown tool is a protocol error: the model is unlikely to fix it.
  if (!tool) {
    return refusal(400, message.id, {
      code: ERROR_CODE.INVALID_PARAMS,
      message: `Unknown tool: ${name}`,
    });
  }

  // Bad arguments are a tool error, so the model sees them and corrects itself.
  const checked = await parseShape(tool.config.inputSchema, args);

  if (!checked.ok) {
    return completed(
      message.id,
      toolFailure(
        "VALIDATION",
        `Invalid arguments for tool ${name}: ${checked.message}`,
      ),
    );
  }

  const value = (await tool.handler(checked.data ?? {}, extraFor(message))) as
    CallToolResult | undefined;
  const failed = await outputFailure(tool, value);

  if (failed) {
    logger.error("mcp.modern.output_invalid", { tool: name }, failed);

    return completed(message.id, toolFailure("INTERNAL", failed, true));
  }

  return completed(
    message.id,
    (value ?? { content: [] }) as Record<string, unknown>,
  );
}

/** The SDK's output check, in words: a declared shape the answer must match. */
async function outputFailure(
  tool: RegisteredTool,
  value: CallToolResult | undefined,
) {
  if (
    !tool.config.outputSchema ||
    !value ||
    !("content" in value) ||
    value.isError
  )
    return null;

  if (!value.structuredContent) {
    return `Output validation error: Tool ${tool.name} has an output schema but no structured content was provided`;
  }

  const checked = await parseShape(
    tool.config.outputSchema,
    value.structuredContent,
  );

  return checked.ok
    ? null
    : `Output validation error: Invalid structured content for tool ${tool.name}: ${checked.message}`;
}

async function readResource(
  message: JsonRpcRequest,
  input: ModernInput,
): Promise<ModernReply> {
  const parsed = ReadResourceRequestSchema.safeParse(message);

  if (!parsed.success) return invalidParams(message, parsed.error.message);

  let uri: URL;

  try {
    uri = new URL(parsed.data.params.uri);
  } catch {
    return invalidParams(message, "uri must be an absolute URL");
  }

  const key = uri.toString();
  const fixed = input.registry.resources.find(
    (entry) => isFixedResource(entry) && entry.uri === key,
  );
  const template = fixed
    ? undefined
    : input.registry.resources
        .filter(isTemplateResource)
        .find((entry) => entry.template.uriTemplate.match(key) !== null);

  // Neither a fixed resource nor a template: not found, as a protocol error.
  if (!fixed && !template) {
    return refusal(400, message.id, {
      code: ERROR_CODE.INVALID_PARAMS,
      message: `Resource not found: ${uri}`,
    });
  }

  const extra = extraFor(message);
  const value = fixed
    ? await fixed.read(uri, extra)
    : await template!.read(
        uri,
        template!.template.uriTemplate.match(key),
        extra,
      );

  // A resource is live data: stale at once, and never shared between callers.
  return completed(message.id, {
    ...(value as Record<string, unknown>),
    ttlMs: CACHE.READ_TTL_MS,
    cacheScope: "private",
  });
}

/** The most values one completion answers with, as in the SDK. */
const MAX_COMPLETIONS = 100;

/**
 * Argument completion for prompts: the team's real ids as a user types. A
 * reference that names nothing completable answers with no values rather than
 * an error, as the SDK does: a host asks for every argument it shows.
 */
async function complete(
  message: JsonRpcRequest,
  input: ModernInput,
): Promise<ModernReply> {
  const parsed = CompleteRequestSchema.safeParse(message);

  if (!parsed.success) return invalidParams(message, parsed.error.message);

  const { ref, argument } = parsed.data.params;
  const none = completed(message.id, {
    completion: { values: [], hasMore: false },
  });

  let completer: ((typed: string | undefined) => unknown) | undefined;

  if (ref.type === "ref/prompt") {
    const prompt = input.registry.prompts.get(ref.name);

    if (!prompt) {
      return refusal(400, message.id, {
        code: ERROR_CODE.INVALID_PARAMS,
        message: `Unknown prompt: ${ref.name}`,
      });
    }

    completer = promptCompleter(prompt, argument.name);
  } else if (ref.type === "ref/resource") {
    // A resource template, named by its URI pattern: `verk://issue/{issueId}`.
    completer = templateCompleter(input.registry, ref.uri, argument.name);
  }

  if (!completer) return none;

  const found = (await completer(argument.value)) as string[];

  return completed(message.id, {
    completion: {
      values: found.slice(0, MAX_COMPLETIONS),
      total: found.length,
      hasMore: found.length > MAX_COMPLETIONS,
    },
  });
}

async function getPrompt(
  message: JsonRpcRequest,
  input: ModernInput,
): Promise<ModernReply> {
  const parsed = GetPromptRequestSchema.safeParse(message);

  if (!parsed.success) return invalidParams(message, parsed.error.message);

  const { name, arguments: args } = parsed.data.params;
  const prompt = input.registry.prompts.get(name);

  if (!prompt) {
    return refusal(400, message.id, {
      code: ERROR_CODE.INVALID_PARAMS,
      message: `Unknown prompt: ${name}`,
    });
  }

  const checked = await parseShape(prompt.config.argsSchema, args ?? {});

  if (!checked.ok) {
    return invalidParams(
      message,
      `Invalid arguments for prompt ${name}: ${checked.message}`,
    );
  }

  const value = (await prompt.callback(
    checked.data ?? {},
    extraFor(message),
  )) as Record<string, unknown>;

  return completed(message.id, value);
}
