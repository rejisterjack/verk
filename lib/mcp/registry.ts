import type { ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type {
  AnySchema,
  AnyObjectSchema,
  ZodRawShapeCompat,
} from "@modelcontextprotocol/sdk/server/zod-compat.js";
import type { ResourceMetadata } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";

// The SDK's own schema helpers, by deep import (the package exports `./*`):
// the modern dispatcher must convert and validate exactly as the legacy
// transport does, so both eras show a client the same schemas and messages.
// tests/unit/mcp-modern.test.ts pins that parity.
import {
  getParseErrorMessage,
  getObjectShape,
  getSchemaDescription,
  isSchemaOptional,
  normalizeObjectSchema,
  safeParseAsync,
} from "@modelcontextprotocol/sdk/server/zod-compat.js";
import {
  isZ4Schema,
  objectFromShape,
} from "@modelcontextprotocol/sdk/server/zod-compat.js";
import {
  getCompleter,
  isCompletable,
} from "@modelcontextprotocol/sdk/server/completable.js";
import { toJsonSchemaCompat } from "@modelcontextprotocol/sdk/server/zod-json-schema-compat.js";

/**
 * What the Verk MCP server registered, kept as a typed record so a second
 * transport (the modern, handshake-free one) can serve the same tools,
 * resources and prompts without reaching into the SDK's private state.
 *
 * The record sits directly above the real McpServer, so it sees what the
 * standards layer handed down: final annotations, the idempotency key on every
 * write, and the wrapped handler. Tools a switched-off surface or a small
 * toolset filters out never get here, so they are absent in both eras alike.
 */

export type ToolInput = ZodRawShapeCompat | AnySchema | undefined;

export type ToolConfig = {
  title?: string;
  description?: string;
  inputSchema?: ToolInput;
  outputSchema?: ToolInput;
  annotations?: ToolAnnotations;
  _meta?: Record<string, unknown>;
};

export type RegisteredTool = {
  name: string;
  config: ToolConfig;
  handler: (...args: unknown[]) => unknown;
};

export type ResourceRegistration =
  | {
      kind: "resource";
      name: string;
      uri: string;
      config: ResourceMetadata;
      read: (...args: unknown[]) => unknown;
    }
  | {
      kind: "template";
      name: string;
      /** The URI pattern, such as `verk://issue/{issueId}`. */
      pattern: string;
      template: ResourceTemplate;
      config: ResourceMetadata;
      read: (...args: unknown[]) => unknown;
    };

export type PromptConfig = {
  title?: string;
  description?: string;
  argsSchema?: ZodRawShapeCompat;
};

export type RegisteredPrompt = {
  name: string;
  config: PromptConfig;
  callback: (...args: unknown[]) => unknown;
};

export type McpRegistry = {
  /** Insertion order is the order `tools/list` answers in, which stays put. */
  tools: Map<string, RegisteredTool>;
  resources: ResourceRegistration[];
  prompts: Map<string, RegisteredPrompt>;
};

export function createRegistry(): McpRegistry {
  return { tools: new Map(), resources: [], prompts: new Map() };
}

export type FixedResource = Extract<ResourceRegistration, { kind: "resource" }>;
export type ResourceTemplateEntry = Extract<
  ResourceRegistration,
  { kind: "template" }
>;

export const isFixedResource = (
  entry: ResourceRegistration,
): entry is FixedResource => entry.kind === "resource";

export const isTemplateResource = (
  entry: ResourceRegistration,
): entry is ResourceTemplateEntry => entry.kind === "template";

/** Wraps a server so everything registered on it is also written to `registry`. */
export function withRegistry<T extends McpServer>(
  server: T,
  registry: McpRegistry,
): T {
  return new Proxy(server, {
    get(target, property) {
      const value = Reflect.get(target, property) as unknown;

      if (typeof value !== "function") return value;

      const call = value as (...args: unknown[]) => unknown;

      if (property === "registerTool") {
        return (
          name: string,
          config: ToolConfig,
          handler: RegisteredTool["handler"],
        ) => {
          registry.tools.set(name, { name, config, handler });

          return call.call(target, name, config, handler);
        };
      }

      if (property === "registerResource") {
        return (
          name: string,
          uriOrTemplate: string | ResourceTemplate,
          config: ResourceMetadata,
          read: (...args: unknown[]) => unknown,
        ) => {
          registry.resources.push(
            typeof uriOrTemplate === "string"
              ? { kind: "resource", name, uri: uriOrTemplate, config, read }
              : {
                  kind: "template",
                  name,
                  pattern: uriOrTemplate.uriTemplate.toString(),
                  template: uriOrTemplate,
                  config,
                  read,
                },
          );

          return call.call(target, name, uriOrTemplate, config, read);
        };
      }

      if (property === "registerPrompt") {
        return (
          name: string,
          config: PromptConfig,
          callback: RegisteredPrompt["callback"],
        ) => {
          registry.prompts.set(name, { name, config, callback });

          return call.call(target, name, config, callback);
        };
      }

      return call.bind(target);
    },
  }) as T;
}

/**
 * A raw shape or a schema as one object schema, the way the SDK stores it.
 * An empty raw shape (a tool that takes nothing) is valid and is wrapped too.
 */
function schemaObject(
  input: ToolInput | undefined,
): AnyObjectSchema | undefined {
  if (!input) return undefined;

  const normalized = normalizeObjectSchema(input);

  if (normalized) return normalized;

  if (
    typeof input === "object" &&
    !isZ4Schema(input as AnySchema) &&
    !("_def" in input)
  ) {
    return objectFromShape(input as ZodRawShapeCompat);
  }

  return input as AnyObjectSchema;
}

const EMPTY_OBJECT_JSON_SCHEMA = { type: "object", properties: {} };

/** The JSON Schema a client sees, converted exactly as the SDK's list handler does. */
export function schemaJson(
  input: ToolInput | undefined,
  io: "input" | "output",
): Record<string, unknown> {
  const obj = schemaObject(input);

  return obj
    ? toJsonSchemaCompat(obj, { strictUnions: true, pipeStrategy: io })
    : EMPTY_OBJECT_JSON_SCHEMA;
}

/** Validates `data` against a raw shape or schema; failures come back as the SDK's message. */
export async function parseShape(
  input: ToolInput | undefined,
  data: unknown,
): Promise<{ ok: true; data: unknown } | { ok: false; message: string }> {
  const obj = schemaObject(input);

  if (!obj) return { ok: true, data };

  const result = await safeParseAsync(obj, data ?? {});

  return result.success
    ? { ok: true, data: result.data }
    : { ok: false, message: getParseErrorMessage(result.error) };
}

/**
 * The completer for one prompt argument, when it has one (see completions.ts).
 * The modern transport answers `completion/complete` with it, exactly as the
 * SDK does for legacy clients.
 */
export function promptCompleter(
  prompt: RegisteredPrompt,
  argument: string,
): ((typed: string | undefined) => unknown) | undefined {
  const field = getObjectShape(schemaObject(prompt.config.argsSchema))?.[
    argument
  ];

  return isCompletable(field)
    ? (getCompleter(field) as
        ((typed: string | undefined) => unknown) | undefined)
    : undefined;
}

/**
 * The completer for one variable of a resource template, found by the template's
 * URI pattern (what `ref/resource` names). The modern transport answers
 * `completion/complete` with it, as the SDK does for legacy clients.
 */
export function templateCompleter(
  registry: McpRegistry,
  pattern: string,
  variable: string,
): ((typed: string | undefined) => unknown) | undefined {
  const entry = registry.resources.find(
    (resource): resource is ResourceTemplateEntry =>
      isTemplateResource(resource) && resource.pattern === pattern,
  );

  return entry?.template.completeCallback(variable) as
    ((typed: string | undefined) => unknown) | undefined;
}

/** A prompt's arguments as `prompts/list` describes them. */
export function promptArguments(
  input: ZodRawShapeCompat | undefined,
):
  | Array<{ name: string; description: string | undefined; required: boolean }>
  | undefined {
  const shape = getObjectShape(schemaObject(input));

  if (!shape) return undefined;

  return Object.entries(shape).map(([name, field]) => ({
    name,
    description: getSchemaDescription(field),
    required: !isSchemaOptional(field),
  }));
}
