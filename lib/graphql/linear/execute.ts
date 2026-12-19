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
import { ZodError } from "zod";

import { linearSchema } from "./schema";

import { AuthError } from "@/lib/errors";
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
      throw new GraphQLError("Query exceeds nesting or fragment limits");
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
        throw new GraphQLError("Query exceeds complexity budget");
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
function format(error: GraphQLError) {
  const original = error.originalError;

  if (!original || original instanceof GraphQLError) return error.toJSON();
  if (original instanceof AuthError)
    return {
      message: original.message,
      path: error.path,
      extensions: { code: original.code },
    };
  if (original instanceof ZodError)
    return {
      message: "Invalid input",
      path: error.path,
      extensions: { code: "BAD_USER_INPUT" },
    };

  return {
    message: "Could not complete operation",
    path: error.path,
    extensions: { code: "INTERNAL_SERVER_ERROR" },
  };
}
export async function executeLinear(
  request: Request,
  principal: WorkspacePrincipal,
) {
  const bad = (message: string) =>
    Response.json(
      { errors: [{ message, extensions: { code: "BAD_USER_INPUT" } }] },
      { status: 400 },
    );
  const body = await request.json().catch(() => null);

  if (typeof body?.query !== "string" || body.query.length > 100000)
    return bad("Provide a query of up to 100000 characters");
  const variables = body.variables ?? {};

  if (typeof variables !== "object" || Array.isArray(variables))
    return bad("Invalid variables");
  try {
    const doc = parse(body.query, { maxTokens: 15000 });
    const errors = validate(linearSchema, doc, undefined, { maxErrors: 15 });

    if (errors.length)
      return Response.json(
        { errors: errors.map((e) => e.toJSON()) },
        { status: 400 },
      );
    const operation = getOperationAST(doc, body.operationName);

    if (!operation) return bad("Select one operation by name");
    if (operation.operation === "mutation" && principal.readOnly)
      return Response.json(
        {
          errors: [
            {
              message: "Read-only credential",
              extensions: { code: "FORBIDDEN" },
            },
          ],
        },
        { status: 403 },
      );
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
      { ...result, errors: result.errors?.map(format) },
      {
        headers: {
          Complexity: String(cost),
          "Complexity-Limit": String(MAX_COST),
          "Cache-Control": "no-store",
        },
      },
    );
  } catch (error) {
    if (error instanceof GraphQLError) return bad(error.message);
    if (error instanceof RangeError) return bad("Query exceeds nesting limits");
    throw error;
  }
}
