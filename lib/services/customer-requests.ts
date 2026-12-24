import { indexSearchDocument, removeSearchDocument } from "./search-index";
import type { Prisma, Role } from "@/lib/generated/prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/errors";
import { assertRole } from "@/lib/roles";
import { randomToken, sha256 } from "@/lib/utils";
import { discussionScope } from "./guest-scope";
import { recordDomainEvent } from "./domain-events";
import { dispatchDomainEvent } from "./event-handlers";
import { isCompanyDomain,domainOf } from "@/lib/email-intake";
import { domainToASCII } from "node:url";

export type CustomerActor = {
  role: Role;
  userId: string;
  serviceAccount?: unknown;
};
export const REQUEST_STATUSES = [
  "OPEN",
  "PLANNED",
  "IN_PROGRESS",
  "DELIVERED",
  "DECLINED",
] as const;
const status = z.enum(REQUEST_STATUSES);
const priority = z.enum(["NONE", "LOW", "MEDIUM", "HIGH", "URGENT"]);
const id = z.string().min(1).max(160);
const links = {
  contactId: id.nullish(),
  projectId: id.nullish(),
  issueId: id.nullish(),
  issueNumber: z.coerce.number().int().positive().optional(),
  priority: priority.optional(),
};
const body = z.string().trim().min(1).max(5000);
const addSchema = z.object({ body, ...links }).strict();
const updateSchema = z
  .object({
    body: body.optional(),
    archived: z.boolean().optional(),
    status: status.optional(),
    message: body.optional(),
    publish: z.boolean().optional(),
    revision: z.number().int().nonnegative(),
    ...links,
  })
  .strict();
const notFound = (): never => {
  throw new AuthError("Request or linked record not found", "NOT_FOUND", 404);
};
const conflict = (): never => {
  throw new AuthError(
    "This request changed. Refresh before saving.",
    "CONFLICT",
    409,
  );
};
async function issueAccess(teamId: string, actor: CustomerActor) {
  assertRole(actor.role, "MEMBER");
  const access = await discussionScope(teamId, actor.userId, actor.role);
  return actor.serviceAccount
    ? { ...access, visibility: "TEAM" as const }
    : access;
}
export async function customerScope(
  teamId: string,
  actor: CustomerActor,
): Promise<Prisma.CustomerRequestWhereInput> {
  const scope = await issueAccess(teamId, actor);
  return {
    customer: { teamId },
    detachedIssueId: null,
    AND: [
      { OR: [{ issueId: null }, { issue: scope }] },
      {
        OR: [
          { projectId: null },
          {
            project: {
              OR: [{ teamId }, { contributors: { some: { teamId } } }],
            },
          },
        ],
      },
    ],
  };
}
const safe = { shareDigest: true } as const;
const include = {
  issue: { select: { id: true, number: true, title: true, status: true } },
  project: { select: { id: true, name: true } },
  contact: { select: { id: true, name: true, email: true } },
  updates: {
    orderBy: [{ createdAt: "desc" as const }, { id: "desc" as const }],
    include: { author: { select: { id: true, name: true, email: true } } },
  },
};
export async function listCustomers(
  teamId: string,
  actor: CustomerActor,
  includeArchived = false,
) {
  const where = { ...(await customerScope(teamId, actor)), archivedAt: null };
  return prisma.customer.findMany({
    where: { teamId, archivedAt: includeArchived ? undefined : null },
    include: {
      _count: { select: { requests: { where } } },
      requests: {
        where,
        select: {
          id: true,
          body: true,
          issueId: true,
          priority: true,
          projectId: true,
          status: true,
          contactId: true,
          createdAt: true,
          revision: true,
        },
        orderBy: { createdAt: "desc" },
      },
    },
    orderBy: [{ arr: "desc" }, { name: "asc" }],
  });
}
export async function customerAccount(
  teamId: string,
  customerId: string,
  actor: CustomerActor,
) {
  const where = await customerScope(teamId, actor);
  return (
    (await prisma.customer.findFirst({
      where: { id: customerId, teamId },
      include: {
        contacts: { orderBy: [{ name: "asc" }, { email: "asc" }] },
        requests: {
          where,
          include,
          omit: safe,
          orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
        },
      },
    })) ?? notFound()
  );
}
export async function saveContact(
  teamId: string,
  customerId: string,
  actor: CustomerActor,
  input: unknown,
) {
  await issueAccess(teamId, actor);
  const { id: contactId, ...data } = z
    .object({
      id: id.optional(),
      name: z.string().trim().min(1).max(120),
      email: z.string().trim().toLowerCase().email().max(254),
      title: z.string().trim().max(120).nullish(),
    })
    .strict()
    .parse(input);
  const result = await prisma.$transaction(async (tx) => {
    if (!(await tx.customer.count({ where: { id: customerId, teamId } })))
      notFound();
    if (
      contactId &&
      !(await tx.customerContact.count({
        where: { id: contactId, customerId },
      }))
    )
      notFound();
    const contact = contactId
      ? await tx.customerContact.update({
          where: { id: contactId, customerId },
          data,
        })
      : await tx.customerContact.create({ data: { ...data, customerId } });
    const event = await recordDomainEvent(
      {
        teamId,
        type: contactId ? "customerContact.updated" : "customerContact.created",
        actorId: actor.userId,
        resourceType: "customerContact",
        resourceId: contact.id,
        payload: { customerId },
      },
      tx,
    );
    return { contact, event };
  });
  await dispatchDomainEvent({ event: result.event });
  return result.contact;
}
export async function deleteContact(
  teamId: string,
  customerId: string,
  contactId: string,
  actor: CustomerActor,
) {
  await issueAccess(teamId, actor);
  const event = await prisma.$transaction(async (tx) => {
    const result = await tx.customerContact.deleteMany({
      where: { id: contactId, customerId, customer: { teamId } },
    });
    if (!result.count) notFound();
    return recordDomainEvent(
      {
        teamId,
        actorId: actor.userId,
        resourceType: "customerContact",
        resourceId: contactId,
        type: "customerContact.deleted",
        payload: { customerId },
      },
      tx,
    );
  });
  await dispatchDomainEvent({ event });
}
async function resolveLinks(
  tx: Prisma.TransactionClient,
  teamId: string,
  customerId: string,
  scope: Prisma.IssueWhereInput,
  data: z.infer<typeof updateSchema> | z.infer<typeof addSchema>,
) {
  if (data.issueNumber && data.issueId)
    throw new AuthError("Choose an issue by number or id", "BAD_REQUEST", 400);
  let issueId = data.issueId;
  if (data.issueNumber || issueId) {
    const issue = await tx.issue.findFirst({
      where: {
        AND: [scope],
        teamId,
        id: issueId ?? undefined,
        number: data.issueNumber,
      },
      select: { id: true },
    });
    issueId = issue?.id ?? notFound();
    const locked=await tx.$queryRaw<{id:string}[]>`SELECT id FROM "Issue" WHERE id=${issueId} AND "teamId"=${teamId} FOR SHARE`;
    if(!locked.length)notFound();
  }
  if (
    data.contactId &&
    !(await tx.customerContact.count({
      where: { id: data.contactId, customerId },
    }))
  )
    notFound();
  if(data.projectId)await tx.$queryRaw`SELECT id FROM "Project" WHERE id=${data.projectId} FOR SHARE`;
  if (
    data.projectId &&
    !(await tx.project.count({
      where: {
        id: data.projectId,
        OR: [{ teamId }, { contributors: { some: { teamId } } }],
        archivedAt: null,
      },
    }))
  )
    notFound();
  return {
    issueId,
    contactId: data.contactId,
    projectId: data.projectId,
    priority: data.priority,
  };
}
export async function addCustomerRequest(
  teamId: string,
  customerId: string,
  input: unknown,
  actor: CustomerActor,
) {
  const scope = await issueAccess(teamId, actor);
  const data = addSchema.parse(input);
  const result = await prisma.$transaction(async (tx) => {
    if (
      !(await tx.customer.count({
        where: { id: customerId, teamId, archivedAt: null },
      }))
    )
      notFound();
    const fields = await resolveLinks(tx, teamId, customerId, scope, data);
    const request = await tx.customerRequest.create({
      data: { customerId, creatorId: actor.userId, body: data.body, ...fields },
      omit: safe,
    });
    const event = await recordDomainEvent(
      {
        teamId,
        actorId: actor.userId,
        type: "customerRequest.created",
        resourceType: "customerRequest",
        resourceId: request.id,
        payload: { customerId, ...fields },
      },
      tx,
    );
    return { event, request };
  });
  await dispatchDomainEvent({ event: result.event });
  return result.request;
}
export async function changeRequest(
  teamId: string,
  customerId: string,
  requestId: string,
  actor: CustomerActor,
  input: unknown,
) {
  const scope = await issueAccess(teamId, actor);
  const requestScope=await customerScope(teamId,actor);
  const data = updateSchema.parse(input);
  if (data.publish && !data.message)
    throw new AuthError(
      "Write the customer-facing update before publishing",
      "BAD_REQUEST",
      400,
    );
  const result = await prisma.$transaction(async (tx) => {
    const where = {
      id: requestId,
      customerId,
      ...requestScope,
    };
    const row = (await tx.customerRequest.findFirst({ where })) ?? notFound();
    if (row.revision !== data.revision) conflict();
    if(data.publish && (data.archived || row.archivedAt || !await tx.customer.count({where:{id:customerId,teamId,archivedAt:null}})))
      throw new AuthError("Restore the account and request before publishing","CONFLICT",409);
    const patch = {
      ...(await resolveLinks(tx, teamId, customerId, scope, {
        ...data,
        projectId:
          data.projectId === row.projectId ? undefined : data.projectId,
      })),
      body: data.body,
      archivedAt:
        data.archived === undefined
          ? undefined
          : data.archived
            ? (row.archivedAt ?? new Date())
            : null,
    };
    const next = data.status ?? row.status;
    const changed = Object.entries(patch)
      .filter(([k, v]) => v !== undefined && v !== row[k as keyof typeof row])
      .map(([k]) => k);
    if (!changed.length && next === row.status && !data.message)
      return {
        request: await tx.customerRequest.findUniqueOrThrow({
          where: { id: requestId },
          omit: safe,
        }),
      };
    const saved = await tx.customerRequest.updateMany({
      where: { ...where, revision: data.revision },
      data: {
        ...patch,
        ...(data.archived ? { shareDigest: null, shareExpiresAt: null } : {}),
        status: next,
        revision: { increment: 1 },
      },
    });
    if (!saved.count) conflict();
    const message =
      data.message ??
      [
        ...(next !== row.status
          ? ["Status changed to " + next.toLowerCase().replaceAll("_", " ")]
          : []),
        ...changed.map((key) =>
          key === "archivedAt"
            ? data.archived
              ? "Archived request"
              : "Restored request"
            : "Changed " + key.replace(/Id$/, ""),
        ),
      ].join(". ");
    await tx.customerRequestUpdate.create({
      data: {
        requestId,
        authorId: actor.userId,
        status: next,
        body: message,
        published: data.publish === true,
      },
    });
    const event = await recordDomainEvent(
      {
        teamId,
        actorId: actor.userId,
        type: "customerRequest.updated",
        resourceType: "customerRequest",
        resourceId: requestId,
        payload: {
          customerId,
          changed,
          status: next,
          published: !!data.publish,
        },
      },
      tx,
    );
    return {
      event,
      request: await tx.customerRequest.findUniqueOrThrow({
        where: { id: requestId },
        omit: safe,
      }),
    };
  });
  if (result.event) await dispatchDomainEvent({ event: result.event });
  return result.request;
}
const progressEdit=z.discriminatedUnion("action",[
  z.object({action:z.literal("withdraw"),revision:z.number().int().nonnegative()}).strict(),
  z.object({action:z.literal("correct"),revision:z.number().int().nonnegative(),message:body,status:status.optional()}).strict(),
]);

export async function editProgress(teamId:string,customerId:string,requestId:string,updateId:string,actor:CustomerActor,input:unknown) {
  const data=progressEdit.parse(input);
  const scope=await customerScope(teamId,actor);
  const {event,revision}=await prisma.$transaction(async tx=>{
    const request=await tx.customerRequest.updateMany({
      where:{...scope,id:requestId,customerId,revision:data.revision,
        ...(data.action==="correct"?{archivedAt:null,customer:{teamId,archivedAt:null}}:{})},
      data:{revision:{increment:1}},
    });
    if(!request.count) conflict();
    const previous=await tx.customerRequestUpdate.findFirst({where:{
      id:updateId,requestId,published:true,withdrawnAt:null,
      ...(actor.role==="MEMBER"?{authorId:actor.userId}:{}),
    }}) ?? notFound();
    await tx.customerRequestUpdate.update({where:{id:previous.id},data:{published:false,withdrawnAt:new Date()}});
    const replacement=data.action==="correct"?await tx.customerRequestUpdate.create({
      data:{requestId,authorId:actor.userId,status:data.status??previous.status,body:data.message,published:true,replacesId:previous.id},
    }):null;
    const event=await recordDomainEvent({teamId,actorId:actor.userId,resourceType:"customerRequest",resourceId:requestId,
      type:replacement?"customerRequest.corrected":"customerRequest.withdrawn",
      payload:{customerId,updateId,replacementId:replacement?.id??null}},tx);
    return {event,revision:data.revision+1};
  });
  await dispatchDomainEvent({event});
  return {revision};
}

export async function deleteCustomerRequest(
  teamId: string,
  requestId: string,
  actor: CustomerActor,
  customerId?: string,
) {
  const scope = await customerScope(teamId, actor);
  const event = await prisma.$transaction(async (tx) => {
    const result = await tx.customerRequest.deleteMany({
      where: { id: requestId, customerId, ...scope },
    });
    if (!result.count) notFound();
    return recordDomainEvent(
      {
        teamId,
        actorId: actor.userId,
        type: "customerRequest.deleted",
        resourceType: "customerRequest",
        resourceId: requestId,
        payload: {},
      },
      tx,
    );
  });
  await dispatchDomainEvent({ event });
}
export async function shareProgress(
  teamId: string,
  customerId: string,
  requestId: string,
  actor: CustomerActor,
  days: number | null,
) {
  assertRole(actor.role, "ADMIN");
  const scope = await customerScope(teamId, actor);
  const ttl = z.number().int().min(1).max(90).nullable().parse(days);
  const token = ttl ? randomToken() : null;
  const expiresAt = ttl ? new Date(Date.now() + ttl * 86400000) : null;
  const digest = token ? await sha256(token) : null;
  const event = await prisma.$transaction(async (tx) => {
    // Lock the linked records before the request, in the same order as archive.
    const row=await tx.customerRequest.findFirst({where:{...scope,id:requestId,customerId},select:{issueId:true,projectId:true,revision:true}})??notFound();
    if(token) {
      await tx.$queryRaw`SELECT id FROM "Customer" WHERE id=${customerId} FOR SHARE`;
      if(row.issueId) await tx.$queryRaw`SELECT id FROM "Issue" WHERE id=${row.issueId} FOR SHARE`;
      if(row.projectId) await tx.$queryRaw`SELECT id FROM "Project" WHERE id=${row.projectId} FOR SHARE`;
    }
    const result = await tx.customerRequest.updateMany({
      where: {
        id: requestId,
        customerId,
        ...scope,
        archivedAt: null,
        customer: { teamId, archivedAt: null },
        revision:row.revision,issueId:row.issueId,projectId:row.projectId,
        ...(token && row.issueId ? {issue:{archivedAt:null}}:{}),
        ...(token && row.projectId ? {project:{archivedAt:null}}:{}),
      },
      data: { shareDigest: digest, shareExpiresAt: expiresAt },
    });
    if (!result.count) notFound();
    return recordDomainEvent(
      {
        teamId,
        actorId: actor.userId,
        type: token ? "customerRequest.shared" : "customerRequest.revoked",
        resourceType: "customerRequest",
        resourceId: requestId,
        payload: { customerId, expiresAt },
      },
      tx,
    );
  });
  await dispatchDomainEvent({ event });
  return { path: token ? "/customer-progress#" + token : null, expiresAt };
}
export async function publishedProgress(token: string) {
  if (!/^[a-f0-9]{64}$/.test(token)) notFound();
  const row =
    (await prisma.customerRequest.findFirst({
      where: {
        shareDigest: await sha256(token),
        shareExpiresAt: { gt: new Date() },
        detachedIssueId: null,
        archivedAt: null,
        customer: { archivedAt: null },
        AND:[{OR:[{issueId:null},{issue:{archivedAt:null}}]},{OR:[{projectId:null},{project:{archivedAt:null}}]}],
      },
      select: {
        customer: { select: { team: { select: { name: true } } } },
        updates: {
          where: { published: true,withdrawnAt:null },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          select: { status: true, body: true, createdAt: true },
        },
      },
    })) ?? notFound();
  return { team: row.customer.team.name, updates: row.updates };
}
function normalizedDomain(value:string){
  const raw=value.trim().toLowerCase().replace(/\.$/,"");
  if(!raw || /[\s\/:@?#\\%]/.test(raw)) return "";
  const ascii=domainToASCII(raw);
  return ascii.length<=120 && ascii.split(".").every(label=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) ? ascii : "";
}
const domainSchema=z.string().transform(normalizedDomain).pipe(z.string().min(1,"Enter a valid domain"));
const accountSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    domains: z
      .array(domainSchema)
      .max(100)
      .optional(),
    externalIds: z.array(z.string().trim().min(1).max(160)).max(100).optional(),
    size: z.number().int().min(0).max(2147483647).nullish(),
    logoUrl: z
      .string()
      .url()
      .max(2048)
      .regex(/^https:\/\//i)
      .nullish(),
    ownerId: id.nullish(),
    status: z.enum(["active", "inactive"]).optional(),
    archived: z.boolean().optional(),
    tier: z.string().trim().max(60).optional(),
    arr: z.number().int().min(0).max(2147483647).optional(),
  })
  .strict();
export async function saveCustomerAccount(
  teamId: string,
  customerId: string | null,
  actor: CustomerActor,
  input: unknown,
) {
  const { domains, archived, externalIds, ...data } =
    accountSchema.parse(input);
  assertRole(actor.role, archived === undefined ? "MEMBER" : "ADMIN");
  if (!customerId && !data.name)
    throw new AuthError("A customer name is required", "BAD_REQUEST", 400);
  const saved = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Team" WHERE id=${teamId} FOR UPDATE`;
    if(externalIds?.length && await tx.customer.count({where:{teamId,id:customerId?{not:customerId}:undefined,externalIds:{hasSome:externalIds}}}))
      throw new AuthError("An external ID already belongs to another account","CONFLICT",409);
    if (
      data.ownerId &&
      !(await tx.membership.count({
        where: {
          teamId,
          userId: data.ownerId,
          role: { not: "GUEST" },
          user: { disabled: false },
        },
      }))
    )
      notFound();
    const patch = {
      ...data,
      externalIds: externalIds ? [...new Set(externalIds)] : undefined,
      domains: domains ? [...new Set(domains)] : undefined,
      domain: domains ? (domains[0] ?? "") : undefined,
      archivedAt:
        archived === undefined ? undefined : archived ? new Date() : null,
    };
    const customer = customerId
      ? await tx.customer.update({
          where: { id: customerId, teamId },
          data: patch,
        })
      : await tx.customer.create({
          data: { teamId, ...patch, name: data.name! },
        });
    if (archived)
      await tx.customerRequest.updateMany({
        where: { customerId: customer.id },
        data: { shareDigest: null, shareExpiresAt: null },
      });
    const event = await recordDomainEvent(
      {
        teamId,
        actorId: actor.userId,
        type: customerId ? "customer.updated" : "customer.created",
        resourceType: "customer",
        resourceId: customer.id,
        payload: { name: customer.name },
      },
      tx,
    );
    return { customer, event };
  });
  await dispatchDomainEvent({ event: saved.event, snapshot: saved.customer });
  const c = saved.customer;
  if (c.archivedAt) await removeSearchDocument(teamId, "customer", c.id);
  else
    await indexSearchDocument({
      teamId,
      kind: "customer",
      resourceId: c.id,
      title: c.name,
      body: c.domains.join(" "),
    });
  return c;
}

/** Match only unambiguous identities. Never merge unrelated companies based on
 * a free mailbox, display name from mail headers, or a conflicting reference. */
export async function recordIntakeDemand(teamId:string,actor:CustomerActor,input:{
  issueId:string;name:string;body:string;email?:string;externalId?:string;
}) {
  const scope=await issueAccess(teamId,actor);
  const email=input.email?.trim().toLowerCase();
  const domain=email ? normalizedDomain(domainOf(email)) : "";
  const externalId=input.externalId?.trim();
  const name=input.name.trim().slice(0,120) || domain;
  if(!name || (externalId && externalId.length>160)) return null;
  const saved=await prisma.$transaction(async tx=>{
    await tx.$queryRaw`SELECT id FROM "Team" WHERE id=${teamId} FOR UPDATE`;
    const issue=await tx.issue.findFirst({where:{...scope,id:input.issueId,archivedAt:null},select:{id:true,priority:true}});
    if(!issue) return null;
    const contactMatches=email ? await tx.customerContact.findMany({
      where:{customer:{teamId},email:{equals:email,mode:"insensitive"}},take:2,select:{id:true,customerId:true},
    }):[];
    if(contactMatches.length>1) return null;
    const contact=contactMatches[0];
    if(email && !contact && !isCompanyDomain(domain)) return null;
    const identities:Prisma.CustomerWhereInput[]=[];
    if(contact) identities.push({id:contact.customerId});
    else if(domain) identities.push({domains:{has:domain}},{domain:{equals:domain,mode:"insensitive"}});
    if(externalId) identities.push({externalIds:{has:externalId}});
    if(!identities.length) identities.push({name:{equals:name,mode:"insensitive"}});
    const matches=await tx.customer.findMany({where:{teamId,OR:identities},take:2});
    if(matches.length>1 || matches[0]?.archivedAt || matches[0]?.status==="inactive") return null;
    const customer=matches[0] ?? await tx.customer.create({data:{teamId,name,domains:domain?[domain]:[],domain,externalIds:externalId?[externalId]:[]}});
    if(await tx.customerRequest.count({where:{customerId:customer.id,issueId:issue.id}})) return null;
    const created=matches.length ? null : await recordDomainEvent({
      teamId,actorId:actor.userId,type:"customer.created",resourceType:"customer",resourceId:customer.id,payload:{name},
    },tx);
    const request=await tx.customerRequest.create({data:{customerId:customer.id,creatorId:actor.userId,priority:issue.priority,contactId:contact?.id,
      body:input.body.trim().slice(0,5000)||"Request",issueId:issue.id},select:{id:true}});
    const event=await recordDomainEvent({teamId,actorId:actor.userId,type:"customerRequest.created",
      resourceType:"customerRequest",resourceId:request.id,payload:{customerId:customer.id,issueId:issue.id,contactId:contact?.id,priority:issue.priority}},tx);
    return {created,event,customer,request};
  });
  if(!saved) return null;
  if(saved.created) await dispatchDomainEvent({event:saved.created,snapshot:saved.customer});
  await dispatchDomainEvent({event:saved.event});
  if(saved.created) await indexSearchDocument({teamId,kind:"customer",resourceId:saved.customer.id,title:saved.customer.name,body:domain});
  return saved.request;
}
