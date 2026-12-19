import { parseFilter, type Filter, type FilterField } from "@/lib/issue-filter";

export const sourcePriorities = [
  "NONE",
  "URGENT",
  "HIGH",
  "MEDIUM",
  "LOW",
] as const;
type RecordValue = Record<string, unknown>;
export function sourceObject(value: unknown): RecordValue {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Expected an object");
  return value as RecordValue;
}
function single(value: unknown) {
  const entries = Object.entries(sourceObject(value));
  if (entries.length !== 1) throw new Error("Expected one comparator");
  return entries[0]!;
}
const references = new Map<string, [FilterField, string]>([
  ["project", ["project", "project"]],
  ["cycle", ["cycle", "cycle"]],
  ["assignee", ["assignee", "user"]],
  ["creator", ["creator", "user"]],
  ["state", ["workflow_status", "state"]],
  ["projectMilestone", ["milestone", "milestone"]],
]);

/** Reject unsupported clauses as a unit. Dropping even one can silently broaden a private view. */
export function translateLinearFilter(
  value: unknown,
  teamId: string,
  resolve: (kind: string, id: string) => string,
  states: Map<string, string[]>,
) {
  let available = 100;
  function compile(raw: unknown, depth: number): Filter {
    if (depth > 4 || --available < 0) throw new Error("Filter is too complex");
    const rules: Filter[] = [];
    for (const [name, condition] of Object.entries(sourceObject(raw))) {
      if (name === "and" || name === "or") {
        if (!Array.isArray(condition) || !condition.length)
          throw new Error("Empty filter group");
        const nested = condition.map((item) => compile(item, depth + 1));
        if (name === "and") rules.push(...nested);
        else rules.push({ op: "or", rules: nested });
        continue;
      }
      const [key, data] = single(condition);
      if (name === "team" && key === "id") {
        const [op, id] = single(data);
        if (op !== "eq" || id !== teamId || depth > 0)
          throw new Error("Cross-team or nested team restriction");
        continue;
      }
      if (
        (name === "title" || name === "description") &&
        key === "containsIgnoreCase" &&
        typeof data === "string"
      ) {
        rules.push({ field: name, op: "contains", value: data });
        continue;
      }
      if (name === "labels") {
        const [k, v] = single(data);
        if (key === "some" && k === "id") {
          const [op, ids] = single(v);
          if (op !== "eq" && op !== "in")
            throw new Error("Unsupported label comparator");
          rules.push({
            field: "label",
            op: "includes_any",
            value: (Array.isArray(ids) ? ids : [ids]).map((id) =>
              resolve("label", String(id)),
            ),
          });
          continue;
        }
        throw new Error("Unsupported labels filter");
      }
      const reference = references.get(name);
      if (reference && key === "null" && typeof data === "boolean") {
        rules.push({
          field: reference[0],
          op: data ? "is_empty" : "is_not_empty",
        });
        continue;
      }
      if (reference?.[1] === "user" && key === "isMe") {
        const [op, v] = single(data);
        if (op !== "eq" || v !== true)
          throw new Error("Unsupported current user filter");
        rules.push({ field: reference[0], op: "is", value: "me" });
        continue;
      }
      const [comparator, operand]: [string, unknown] = reference
        ? single(data)
        : [key, data];
      if (!["in", "nin", "eq", "neq"].includes(comparator))
        throw new Error("Unsupported filter comparator");
      const negative = comparator === "neq" || comparator === "nin";
      const inputs = Array.isArray(operand) ? operand : [operand];
      if (!inputs.length || inputs.length > 50)
        throw new Error("Unsupported filter length");
      if (reference && key === "id") {
        rules.push({
          field: reference[0],
          op: negative ? "not_in" : "in",
          value: inputs.map((id) => resolve(reference[1], String(id))),
        });
        continue;
      }
      if (name === "state" && key === "type") {
        const ids = inputs.flatMap((t) => {
          const group = states.get(String(t));
          if (!group?.length) throw new Error("Unsupported workflow type");
          return group;
        });
        rules.push({
          field: "workflow_status",
          op: negative ? "not_in" : "in",
          value: ids,
        });
        continue;
      }
      if (name === "priority") {
        const priorities = inputs.map((p) => {
          const priority = sourcePriorities[Number(p)];
          if (typeof p !== "number" || !priority)
            throw new Error("Unknown priority");
          return priority;
        });
        rules.push({
          field: "priority",
          op: negative ? "not_in" : "in",
          value: priorities,
        });
        continue;
      }
      throw new Error("Unsupported Linear filter field");
    }
    if (!rules.length && depth) throw new Error("Empty filter group");
    return rules.length === 1 ? rules[0]! : { op: "and", rules };
  }
  return parseFilter(compile(value, 0));
}
