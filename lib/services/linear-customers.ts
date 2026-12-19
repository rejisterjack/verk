import type {
  Prisma,
  Customer,
  CustomerRequest,
} from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/errors";
import { PRIORITY_BY_VALUE, priorityValue } from "@/lib/priority";
import { connection, type PageArgs } from "@/lib/graphql/linear/connection";
import { named, idFilter, textFilter } from "@/lib/graphql/linear/filters";
import type { WorkspaceAccess } from "./workspace-access";
import {
  saveCustomerAccount,
  addCustomerRequest,
  changeRequest,
  deleteCustomerRequest,
} from "./customer-requests";

type Named = NonNullable<Parameters<typeof named>[0]>;
type NeedArgs = PageArgs & {
  filter?: {
    id?: Named["id"];
    customer?: Named;
    issue?: Named & { title?: Named["name"] };
    project?: Named;
  };
};
type Ref = { id: string };
type Input = { input: Record<string, unknown> };
const missing = (): never => {
  throw new AuthError("Customer or request not found", "NOT_FOUND", 404);
};
const bad = (message: string): never => {
  throw new AuthError(message, "BAD_REQUEST", 400);
};
const dates = (row: {
  id: string;
  createdAt: Date;
  updatedAt: Date;
  archivedAt: Date | null;
}) => ({
  id: row.id,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
  archivedAt: row.archivedAt?.toISOString(),
});
const orderBy = [{ createdAt: "desc" as const }, { id: "desc" as const }];
type Need = Omit<CustomerRequest, "shareDigest">;
export function linearCustomers(
  ctx: WorkspaceAccess,
  person: (id: string | null) => unknown,
  getIssue: (id: string) => unknown,
  project: (id: string | null) => unknown,
) {
  const teamIds = ctx.teamIds.filter(
    (id) => ctx.teams.get(id)?.role !== "GUEST",
  );
  const scope = { teamId: { in: teamIds } };
  const visible: Prisma.CustomerRequestWhereInput = {
    customer: scope,
    detachedIssueId: null,
    AND: [
      { OR: [{ issueId: null }, { issue: ctx.issues }] },
      { OR: [{ projectId: null }, { project: ctx.projects }] },
    ],
  };
  const actor = (teamId: string) => {
    const member = ctx.teams.get(teamId);
    if (!member || member.role === "GUEST" || ctx.readOnly)
      throw new AuthError("Write access required", "FORBIDDEN", 403);
    return { role: member.role, userId: ctx.userId };
  };
  const url = (row: Customer) =>
    (process.env.AUTH_URL ?? "").replace(/\/$/, "") +
    "/t/" +
    ctx.teams.get(row.teamId)?.team.slug +
    "/customers/" +
    row.id;
  const customer = async (id: string) =>
    (await prisma.customer.findFirst({ where: { ...scope, id } })) ?? missing();
  async function request({ id, hash }: { id?: string; hash?: string }) {
    if (!!id === !!hash || (!id && (hash?.length ?? 0) < 8))
      bad(
        "Specify a request id or a unique prefix of at least eight characters",
      );
    const rows = await prisma.customerRequest.findMany({
      where: { ...visible, id: id || { startsWith: hash } },
      omit: { shareDigest: true },
      take: 2,
    });
    return rows.length === 1 ? rows[0]! : missing();
  }
  function needNode(row: Need): Record<string, unknown> {
    return {
      ...dates(row),
      priority: priorityValue(row.priority),
      body: row.body,
      content: row.body,
      creator: () => person(row.creatorId),
      customer: async () => customerNode(await customer(row.customerId)),
      issue: () => (row.issueId ? getIssue(row.issueId) : null),
      project: () => project(row.projectId),
      url: async () => url(await customer(row.customerId)) + "#" + row.id,
    };
  }
  function customerNode(row: Customer): Record<string, unknown> {
    const where = { ...visible, customerId: row.id, archivedAt: null };
    return {
      ...dates(row),
      slugId: row.id,
      name: row.name,
      domains: row.domains.length
        ? row.domains
        : row.domain
          ? [row.domain]
          : [],
      externalIds: row.externalIds,
      size: row.size,
      revenue: row.arr,
      logoUrl: row.logoUrl,
      owner: () => person(row.ownerId),
      url: url(row),
      tier: row.tier
        ? { id: row.tier, name: row.tier, displayName: row.tier }
        : null,
      status: {
        id: row.status,
        name: row.status,
        displayName: row.status === "active" ? "Active" : "Inactive",
        type: row.status,
      },
      approximateNeedCount: () => prisma.customerRequest.count({ where }),
      needs: async () =>
        (
          await prisma.customerRequest.findMany({
            where,
            omit: { shareDigest: true },
            orderBy,
          })
        ).map(needNode),
    };
  }
  function needs(a: NeedArgs, extra: Prisma.CustomerRequestWhereInput = {}) {
    const f = a.filter;
    return connection(
      "CustomerNeed",
      a,
      (page) =>
        prisma.customerRequest.findMany({
          ...page,
          omit: { shareDigest: true },
          where: {
            AND: [
              visible,
              extra,
              {
                id: idFilter(f?.id),
                customer: {
                  ...named(f?.customer),
                  archivedAt: a.includeArchived ? undefined : null,
                },
                archivedAt: a.includeArchived ? undefined : null,
                issue: f?.issue?.null
                  ? null
                  : f?.issue
                    ? {
                        id: idFilter(f.issue.id),
                        title: textFilter(f.issue.title),
                      }
                    : undefined,
                project: f?.project?.null
                  ? null
                  : f?.project
                    ? named(f.project)
                    : undefined,
              },
            ],
          },
          orderBy,
        }),
      needNode,
    );
  }
  async function saveAccount(
    { teamId: requested, revenue, tierId, statusId, ...data }: Input["input"],
    id?: string,
  ) {
    const teamId =
      id !== undefined
        ? (await customer(id)).teamId
        : typeof requested === "string"
          ? requested
          : teamIds.length === 1
            ? teamIds[0]!
            : bad("Specify teamId for this workspace");
    const row = await saveCustomerAccount(teamId, id ?? null, actor(teamId), {
      ...data,
      arr: revenue === null ? 0 : revenue,
      tier: tierId === null ? "" : tierId,
      status: statusId,
    });
    return {
      success: true,
      lastSyncId: row.updatedAt.getTime(),
      customer: customerNode(row),
    };
  }
  async function saveNeed(
    { customerId, priority, ...input }: Input["input"],
    id?: string,
    archived?: boolean,
  ) {
    const old = id !== undefined ? await request({ id }) : null;
    const c = await customer(
      old?.customerId ??
        (typeof customerId === "string" ? customerId : missing()),
    );
    const a = actor(c.teamId);
    const fields = {
      ...input,
      priority:
        priority == null
          ? undefined
          : typeof priority === "number" && Number.isInteger(priority)
            ? (PRIORITY_BY_VALUE[priority] ?? bad("Invalid priority"))
            : bad("Invalid priority"),
    };
    const row = old
      ? await changeRequest(c.teamId, c.id, old.id, a, {
          ...fields,
          revision: old.revision,
          archived,
        })
      : await addCustomerRequest(c.teamId, c.id, fields, a);
    const node = needNode(row);
    return {
      success: true,
      lastSyncId: row.updatedAt.getTime(),
      need: node,
      entity: node,
      updatedRelatedNeeds: [],
    };
  }
  return {
    needs,
    root: {
      customer: async ({ id }: Ref) => customerNode(await customer(id)),
      customers: (a: PageArgs & { filter?: Named }) =>
        connection(
          "Customer",
          a,
          (page) =>
            prisma.customer.findMany({
              ...page,
              where: {
                ...scope,
                ...named(a.filter),
                archivedAt: a.includeArchived ? undefined : null,
              },
              orderBy,
            }),
          customerNode,
        ),
      customerNeed: async (a: { id?: string; hash?: string }) =>
        needNode(await request(a)),
      customerNeeds: (a: NeedArgs) => needs(a),
      customerCreate: ({ input }: Input) => saveAccount(input),
      customerUpdate: ({ id, input }: Ref & Input) => saveAccount(input, id),
      customerNeedCreate: ({ input }: Input) => saveNeed(input),
      customerNeedUpdate: ({ id, input }: Ref & Input) => saveNeed(input, id),
      customerNeedArchive: ({ id }: Ref) => saveNeed({}, id, true),
      customerNeedUnarchive: ({ id }: Ref) => saveNeed({}, id, false),
      customerNeedDelete: async ({ id }: Ref) => {
        const row = await request({ id });
        const c = await customer(row.customerId);
        await deleteCustomerRequest(c.teamId, id, actor(c.teamId), c.id);
        return { success: true, lastSyncId: Date.now(), entityId: id };
      },
    },
  };
}
