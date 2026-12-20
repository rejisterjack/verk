import type { GraphQLError } from "graphql";

import { formatError, unsupported, type LinearErrorShape } from "./errors";
import {
  UNSUPPORTED_ARGS,
  UNSUPPORTED_FIELDS,
  UNSUPPORTED_TYPES,
  UNSUPPORTED_VALUES,
} from "./unsupported";

type Kind = "field" | "argument" | "type" | "value";

/**
 * Tells a Linear operation this Verk does not serve from a query that is simply wrong. graphql-js
 * reports both the same way — "Cannot query field …" — so each validation error is looked up in
 * the manifest generated from the pinned Linear schema. A field, argument, enum value or type
 * Linear has is answered with `UNSUPPORTED_OPERATION` and named; anything else is the client's
 * mistake and stays a `BAD_USER_INPUT`. Nothing here is an empty page: a client that asked for
 * what Verk lacks is told so, and one that asked for what Verk has gets its real result.
 */
export function tagValidationErrors(errors: readonly GraphQLError[]): {
  errors: LinearErrorShape[];
  unsupported: string[];
} {
  const named: string[] = [];
  const shaped = errors.map((error) => {
    const found = lookup(error.message);

    if (found) {
      named.push(found.subject);

      return {
        message: unsupported(found.kind, found.subject).message,
        locations: error.locations,
        extensions: {
          code: "UNSUPPORTED_OPERATION",
          type: "UnsupportedOperationError",
          linear: found.subject,
          reason: "not served by this Verk",
        },
      };
    }

    return { ...formatError(error), locations: error.locations };
  });

  return { errors: shaped, unsupported: named };
}

function lookup(message: string): { kind: Kind; subject: string } | null {
  const field = /^Cannot query field "(\w+)" on type "(\w+)"/.exec(message);

  // A root field whose type Verk lacks (`documents` on `Query`) is in the type list, so the
  // field check reads that set as well.
  if (field)
    return inList(UNSUPPORTED_FIELDS[field[2]], field[1]) ||
      UNSUPPORTED_TYPES.has(field[1])
      ? { kind: "field", subject: `${field[2]}.${field[1]}` }
      : null;
  const input = /^Field "(\w+)" is not defined by type "(\w+)"/.exec(message);

  if (input)
    return inList(UNSUPPORTED_FIELDS[input[2]], input[1])
      ? { kind: "field", subject: `${input[2]}.${input[1]}` }
      : null;
  const argument = /^Unknown argument "(\w+)" on field "(\w+)\.(\w+)"/.exec(
    message,
  );

  if (argument)
    return inList(
      UNSUPPORTED_ARGS[`${argument[2]}.${argument[3]}`],
      argument[1],
    )
      ? {
          kind: "argument",
          subject: `${argument[2]}.${argument[3]}(${argument[1]})`,
        }
      : null;
  const value = /^Value "(\w+)" does not exist in "(\w+)" enum/.exec(message);

  if (value)
    return inList(UNSUPPORTED_VALUES[value[2]], value[1])
      ? { kind: "value", subject: `${value[2]}.${value[1]}` }
      : null;
  const type = /^Unknown type "(\w+)"/.exec(message);

  if (type)
    return UNSUPPORTED_TYPES.has(type[1])
      ? { kind: "type", subject: type[1] }
      : null;

  return null;
}

function inList(list: readonly string[] | undefined, name: string): boolean {
  return Array.isArray(list) && list.includes(name);
}
