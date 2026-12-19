import { GraphQLError } from "graphql";
import { isGroup, type Filter } from "@/lib/issue-filter";
import { priorityValue } from "@/lib/priority";

/** Only emit filters that round-trip without widening the selected set. */
export function linearFilterData(node: Filter | null): Record<string, unknown> {
  if (!node) return {};
  if (isGroup(node))
    return node.rules.length
      ? { [node.op]: node.rules.map(linearFilterData) }
      : {};
  const { field, op, value } = node;
  const comparator = (
    { is: "eq", is_not: "neq", in: "in", not_in: "nin" } as Record<
      string,
      string
    >
  )[op];
  if ((field === "title" || field === "description") && op === "contains")
    return { [field]: { containsIgnoreCase: value } };
  if (field === "label" && op === "includes_any")
    return { labels: { some: { id: { in: value } } } };
  if (field === "priority" && comparator)
    return {
      priority: {
        [comparator]: Array.isArray(value)
          ? value.map(priorityValue)
          : priorityValue(String(value)),
      },
    };
  const ref = (
    {
      workflow_status: "state",
      assignee: "assignee",
      creator: "creator",
      milestone: "projectMilestone",
      cycle: "cycle",
      project: "project",
    } as Record<string, string>
  )[field];
  if (ref) {
    if (op === "is_empty" || op === "is_not_empty")
      return { [ref]: { null: op === "is_empty" } };
    if (value === "me" && op === "is") return { [ref]: { isMe: { eq: true } } };
    if (
      comparator &&
      value !== "me" &&
      !(Array.isArray(value) && value.includes("me"))
    )
      return { [ref]: { id: { [comparator]: value } } };
  }
  throw new GraphQLError("This saved view has no equivalent Linear filter", {
    extensions: { code: "UNSUPPORTED_FILTER" },
  });
}
