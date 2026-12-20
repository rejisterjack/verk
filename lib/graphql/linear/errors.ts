import { GraphQLError } from "graphql";
import { ZodError } from "zod";

import { logger } from "@/lib/logger";

/**
 * The typed errors of `/api/graphql`, in the shape a Linear client reads: every entry carries
 * `extensions.code`, Verk's machine-readable name, and `extensions.type`, the name Linear's SDK
 * gives the same condition where it has one. A client tells an operation Verk does not serve
 * (`UNSUPPORTED_OPERATION`) from a page that is merely empty, a credential that may do too little
 * (`FORBIDDEN`) from one that is unknown (`UNAUTHENTICATED`), and a budget spent (`RATE_LIMITED`,
 * `COMPLEXITY_LIMIT_EXCEEDED`) from a malformed query (`BAD_USER_INPUT`).
 */
export const ERROR_TYPES = {
  UNAUTHENTICATED: "AuthenticationError",
  FORBIDDEN: "AuthorizationError",
  INSUFFICIENT_PERMISSIONS: "InsufficientPermissionsError",
  READ_ONLY: "ReadOnlyError",
  NOT_FOUND: "ResourceNotFound",
  BAD_USER_INPUT: "InvalidInputError",
  UNSUPPORTED_OPERATION: "UnsupportedOperationError",
  UNSUPPORTED_FILTER: "UnsupportedFilterError",
  RATE_LIMITED: "RateLimitExceededError",
  COMPLEXITY_LIMIT_EXCEEDED: "ComplexityLimitExceededError",
  CONFLICT: "ConflictError",
  INTERNAL_SERVER_ERROR: "UnexpectedError",
} as const;

export type ErrorCode = keyof typeof ERROR_TYPES;

const FROM_HTTP: Record<string, ErrorCode> = {
  UNAUTHORIZED: "UNAUTHENTICATED",
  FORBIDDEN: "FORBIDDEN",
  NOT_FOUND: "NOT_FOUND",
  BAD_REQUEST: "BAD_USER_INPUT",
  CONFLICT: "CONFLICT",
};

export type LinearErrorShape = {
  message: string;
  path?: readonly (string | number)[];
  locations?: unknown;
  extensions: { code: string; type: string; [extra: string]: unknown };
};

/** A typed error for a resolver to throw. */
export function linearError(
  code: ErrorCode,
  message: string,
  extra: Record<string, unknown> = {},
): GraphQLError {
  return new GraphQLError(message, {
    extensions: { code, type: ERROR_TYPES[code], ...extra },
  });
}

/** An operation the pinned Linear schema has and this Verk does not serve. Never an empty page. */
export function unsupported(
  kind: "field" | "argument" | "type" | "value",
  subject: string,
) {
  return linearError(
    "UNSUPPORTED_OPERATION",
    `${subject} is a Linear ${kind} this Verk does not support`,
    { linear: subject, reason: "not served by this Verk" },
  );
}

/** A resolver's error for the response: typed, and never revealing what went wrong inside. */
export function formatError(error: GraphQLError): LinearErrorShape {
  const original = error.originalError;

  if (original instanceof ZodError) {
    return {
      message: "Invalid input",
      path: error.path,
      extensions: { code: "BAD_USER_INPUT", type: ERROR_TYPES.BAD_USER_INPUT },
    };
  }
  // An `AuthError`, or the plain error `assertRole` throws: an HTTP code the service chose.
  const httpCode =
    original && !(original instanceof GraphQLError)
      ? (original as { code?: unknown }).code
      : undefined;

  if (typeof httpCode === "string") {
    const code = FROM_HTTP[httpCode] ?? "BAD_USER_INPUT";

    return {
      message: original!.message,
      path: error.path,
      extensions: { code, type: ERROR_TYPES[code] },
    };
  }
  if (original && !(original instanceof GraphQLError)) {
    // The person sees nothing of the cause; the operator sees all of it.
    logger.error(
      "graphql.linear.resolver_failed",
      { path: (error.path ?? []).join(".") },
      original,
    );

    return {
      message: "Could not complete operation",
      path: error.path,
      extensions: {
        code: "INTERNAL_SERVER_ERROR",
        type: ERROR_TYPES.INTERNAL_SERVER_ERROR,
      },
    };
  }
  // A GraphQLError a resolver threw: its code stays; one with none is a refused input.
  const given = error.extensions?.code;
  const typed =
    typeof given === "string" && given in ERROR_TYPES
      ? (given as ErrorCode)
      : "BAD_USER_INPUT";

  return {
    message: error.message,
    path: error.path,
    extensions: {
      ...error.extensions,
      code: typed,
      type: ERROR_TYPES[typed],
    },
  };
}

/** A whole-request refusal in the same shape, with the status a client expects for it. */
export function linearErrorResponse(
  status: number,
  code: ErrorCode,
  message: string,
  headers: Record<string, string> = {},
): Response {
  return Response.json(
    {
      errors: [{ message, extensions: { code, type: ERROR_TYPES[code] } }],
    },
    {
      status,
      headers: { "Cache-Control": "no-store", ...headers },
    },
  );
}
