import type { Prisma, WorkflowStatusType } from "@/lib/generated/prisma/client";

import { GraphQLError } from "graphql";

type Id = { eq?: string; neq?: string; in?: string[]; nin?: string[] };
type Text = {
  eq?: string;
  neq?: string;
  contains?: string;
  containsIgnoreCase?: string;
  startsWith?: string;
};
type Named = { null?: boolean; id?: Id; name?: Text };
type Team = Named & { key?: Text };
type User = Named & { isMe?: { eq?: boolean; neq?: boolean }; email?: Text };
type State = Named & { team?: Team; type?: Text };
type Filter = Named & {
  team?: Team;
  title?: Text;
  state?: State;
  creator?: User;
  assignee?: User;
  cycle?: Named;
  project?: Named;
  and?: Filter[];
  or?: Filter[];
};
export const idFilter = (id?: Id) =>
  id
    ? {
        equals: id.eq ?? undefined,
        not: id.neq ?? undefined,
        in: id.in ?? undefined,
        notIn: id.nin ?? undefined,
      }
    : undefined;
export function textFilter(t?: Text) {
  if (!t) return undefined;
  if (
    t.containsIgnoreCase != null &&
    [t.contains, t.eq, t.neq, t.startsWith].some((v) => v != null)
  )
    throw new GraphQLError(
      "Use separate filters for case insensitive comparisons",
    );

  return {
    equals: t.eq ?? undefined,
    not: t.neq ?? undefined,
    contains: t.containsIgnoreCase ?? t.contains ?? undefined,
    startsWith: t.startsWith ?? undefined,
    mode: t.containsIgnoreCase != null ? ("insensitive" as const) : undefined,
  };
}
export const named = (f?: Named) => ({
  id: idFilter(f?.id),
  name: textFilter(f?.name),
});
export const teamFilter = (f?: Team) => ({
  ...named(f),
  key: textFilter(f?.key),
});
export function userFilter(
  f: User | undefined,
  userId: string,
): Prisma.UserWhereInput {
  return {
    ...named(f),
    email: textFilter(f?.email),
    AND: [
      ...(f?.isMe?.eq == null
        ? []
        : [{ id: f.isMe.eq ? userId : { not: userId } }]),
      ...(f?.isMe?.neq == null
        ? []
        : [{ id: f.isMe.neq ? { not: userId } : userId }]),
    ],
  };
}
export function stateFilter(f?: State): Prisma.WorkflowStatusWhereInput {
  const types: WorkflowStatusType[] = [
    "backlog",
    "unstarted",
    "started",
    "completed",
    "canceled",
  ];
  const t = f?.type;

  return {
    ...named(f),
    team: f?.team ? teamFilter(f.team) : undefined,
    OR: t
      ? ([...types, "duplicate"] as const)
          .filter(
            (value) =>
              (t.eq == null || value === t.eq) &&
              value !== t.neq &&
              value.startsWith(t.startsWith ?? "") &&
              value.includes(t.contains ?? "") &&
              value.includes(t.containsIgnoreCase?.toLowerCase() ?? ""),
          )
          .map((value): Prisma.WorkflowStatusWhereInput =>
            value === "duplicate"
              ? { type: "canceled", key: "duplicate" }
              : value === "canceled"
                ? { type: value, key: { not: "duplicate" } }
                : { type: value },
          )
      : undefined,
  };
}
export function issueFilter(
  f: Filter | undefined,
  userId: string,
): Prisma.IssueWhereInput {
  let remaining = 100;

  function compile(input: Filter, depth: number): Prisma.IssueWhereInput {
    if (--remaining < 0 || depth > 10)
      throw new GraphQLError("Issue filter too complex");

    return {
      id: idFilter(input.id),
      title: textFilter(input.title),
      team: input.team ? teamFilter(input.team) : undefined,
      workflowStatus: input.state ? stateFilter(input.state) : undefined,
      creator:
        input.creator && !input.creator.null
          ? userFilter(input.creator, userId)
          : undefined,
      externalCreator: input.creator?.null
        ? { not: null }
        : input.creator
          ? null
          : undefined,
      assigneeId:
        input.assignee?.null == null
          ? undefined
          : input.assignee.null
            ? null
            : { not: null },
      assignee:
        input.assignee && !input.assignee.null
          ? userFilter(input.assignee, userId)
          : undefined,
      projectId:
        input.project?.null == null
          ? undefined
          : input.project.null
            ? null
            : { not: null },
      project:
        input.project && !input.project.null ? named(input.project) : undefined,
      cycleId:
        input.cycle?.null == null
          ? undefined
          : input.cycle.null
            ? null
            : { not: null },
      cycle: input.cycle && !input.cycle.null ? named(input.cycle) : undefined,
      AND: input.and?.map((child) => compile(child, depth + 1)),
      OR: input.or?.map((child) => compile(child, depth + 1)),
    };
  }

  return f ? compile(f, 0) : {};
}
