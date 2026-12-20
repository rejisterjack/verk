import {
  execute,
  parse,
  validate,
  getOperationAST,
  Kind,
  GraphQLError,
  valueFromASTUntyped,
  type SelectionSetNode,
  type DocumentNode,
} from "graphql";

import { linearSchema } from "./schema";
import {
  ERROR_TYPES,
  formatError,
  linearError,
  linearErrorResponse,
  unsupported,
} from "./errors";
import { tagValidationErrors } from "./support";

import { linearApi } from "@/lib/services/linear-api";
import {
  workspaceAccess,
  type WorkspacePrincipal,
} from "@/lib/services/workspace-access";

const MAX_COST = 20000;
const connections = new Set([
  "teams",
  "webhooks",
  "notifications",
  "users",
  "members",
  "issues",
  "searchIssues",
  "workflowStates",
  "states",
  "stateHistory",
  "issueLabels",
  "labels",
  "projects",
  "cycles",
  "comments",
  "attachments",
  "reactions",
  "children",
  "subscribers",
  "__schema",
  "types",
  "fields",
  "inputFields",
  "enumValues",
  "possibleTypes",
]);

function complexity(
  doc: DocumentNode,
  selection: SelectionSetNode,
  variables: Record<string, unknown>,
) {
  const fragments = new Map(
    doc.definitions.flatMap((d) =>
      d.kind === Kind.FRAGMENT_DEFINITION
        ? [[d.name.value, d.selectionSet] as const]
        : [],
    ),
  );
  let fields = 0,
    cost = 0,
    steps = 0;

  function walk(set: SelectionSetNode, depth: number, weight: number) {
    if (depth > 20 || ++steps > 4000)
      throw linearError(
        "COMPLEXITY_LIMIT_EXCEEDED",
        "Query exceeds nesting or fragment limits",
      );
    for (const node of set.selections) {
      if (node.kind !== Kind.FIELD) {
        const child =
          node.kind === Kind.INLINE_FRAGMENT
            ? node.selectionSet
            : fragments.get(node.name.value);

        if (child) walk(child, depth + 1, weight);
        continue;
      }
      cost += weight;
      if (++fields > 1600 || cost > MAX_COST)
        throw linearError(
          "COMPLEXITY_LIMIT_EXCEEDED",
          "Query exceeds complexity budget",
        );
      if (!node.selectionSet) continue;
      let multiplier = 1;

      if (
        connections.has(node.name.value) &&
        ![
          "__schema",
          "types",
          "fields",
          "inputFields",
          "enumValues",
          "possibleTypes",
        ].includes(node.name.value)
      ) {
        const arg = node.arguments?.find(
          (a) => a.name.value === "first" || a.name.value === "last",
        );
        const count = arg ? valueFromASTUntyped(arg.value, variables) : null;

        multiplier =
          typeof count === "number" && Number.isInteger(count) && count > 0
            ? count
            : 50;
      }
      walk(node.selectionSet, depth + 1, weight * multiplier);
    }
  }
  walk(selection, 0, 1);

  return cost;
}
/**
 * One operation against the Linear-shaped schema. Every refusal is typed (`errors.ts`): a query
 * that asks for what Linear has and Verk does not serve gets `UNSUPPORTED_OPERATION`, never an
 * empty page; a query that is merely wrong gets `BAD_USER_INPUT`; a budget spent gets its own
 * code; a resolver's unhandled failure reveals nothing and is logged whole.
 */
export async function executeLinear(
  request: Request,
  principal: WorkspacePrincipal,
) {
  const refuse = (
    status: number,
    code: keyof typeof ERROR_TYPES,
    message: string,
    headers: Record<string, string> = {},
  ) =>
    linearErrorResponse(status, code, message, {
      "Complexity-Limit": String(MAX_COST),
      ...headers,
    });
  const bad = (message: string, headers: Record<string, string> = {}) =>
    refuse(400, "BAD_USER_INPUT", message, headers);
  const body = await request.json().catch(() => null);

  if (typeof body?.query !== "string" || body.query.length > 100000)
    return bad("Provide a query of up to 100000 characters");
  const variables = body.variables ?? {};

  if (typeof variables !== "object" || Array.isArray(variables))
    return bad("Invalid variables");
  try {
    const doc = parse(body.query, { maxTokens: 15000 });
    const checked = tagValidationErrors(
      validate(linearSchema, doc, undefined, { maxErrors: 15 }),
    );

    if (checked.errors.length)
      return Response.json(
        { errors: checked.errors },
        {
          status: 400,
          headers: {
            "Cache-Control": "no-store",
            ...(checked.unsupported.length
              ? {
                  "X-Verk-Unsupported-Operations":
                    checked.unsupported.join(", "),
                }
              : {}),
          },
        },
      );
    const operation = getOperationAST(doc, body.operationName);

    if (!operation) return bad("Select one operation by name");
    // Linear streams subscriptions; this Verk serves request and response alone.
    if (operation.operation === "subscription")
      return refuse(
        400,
        "UNSUPPORTED_OPERATION",
        unsupported("type", "Subscription").message,
      );
    if (operation.operation === "mutation" && principal.readOnly)
      return refuse(403, "FORBIDDEN", "Read-only credential");
    const defaults = Object.fromEntries(
      (operation.variableDefinitions ?? [])
        .filter((v) => v.defaultValue)
        .map((v) => [
          v.variable.name.value,
          valueFromASTUntyped(v.defaultValue!),
        ]),
    );
    const cost = complexity(doc, operation.selectionSet, {
      ...defaults,
      ...variables,
    });
    const context = await workspaceAccess(principal);
    const result = await execute({
      schema: linearSchema,
      document: doc,
      operationName: body.operationName,
      variableValues: variables,
      rootValue: linearApi(context),
    });

    return Response.json(
      { ...result, errors: result.errors?.map(formatError) },
      {
        headers: {
          Complexity: String(cost),
          "Complexity-Limit": String(MAX_COST),
          "Cache-Control": "no-store",
        },
      },
    );
  } catch (error) {
    if (error instanceof GraphQLError) {
      const code = error.extensions?.code;
      const typed =
        typeof code === "string" && code in ERROR_TYPES
          ? (code as keyof typeof ERROR_TYPES)
          : "BAD_USER_INPUT";

      return refuse(400, typed, error.message);
    }
    if (error instanceof RangeError) return bad("Query exceeds nesting limits");
    throw error;
  }
}
