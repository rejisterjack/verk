import {z} from "zod";
import {REQUEST_STATUSES,customerScope} from "@/lib/services/customer-requests";
import type {DemandIssue} from "@/lib/demand";
import NextLink from "next/link";
import { notFound } from "next/navigation";

import { EmptyState } from "@/components/empty-state";
import { ViewToolbar } from "@/components/page-header";
import { formatArr, rankDemand } from "@/lib/demand";
import { prisma } from "@/lib/db";
import { requireTeamBySlug } from "@/lib/rbac";

import { issueKeyFor } from "@/lib/team-key";

export default async function DemandPage({
  params,
  searchParams,
}: {
  params: Promise<{ teamSlug: string }>;
  searchParams:Promise<Record<string,string|undefined>>;
}) {
  const { teamSlug } = await params;
  const query = await searchParams;
  let teamCtx;

  try {
    teamCtx = await requireTeamBySlug(teamSlug, "MEMBER");
  } catch {
    notFound();
  }
  const teamId = teamCtx.team.id;
  const actor={userId:teamCtx.user.id,role:teamCtx.membership.role};
  const scope=await customerScope(teamId,actor);
  const projects=query.group==="projects";
  const priorities=["NONE","URGENT","HIGH","MEDIUM","LOW"] as const;
  const filters=z.object({
    customer:z.string().max(160).catch(""),tier:z.string().max(60).catch(""),
    priority:z.enum(priorities).optional().catch(undefined),status:z.enum(REQUEST_STATUSES).optional().catch(undefined),
    minArr:z.coerce.number().int().min(0).max(2147483647).catch(0),minCustomers:z.coerce.number().int().min(1).catch(1),
  }).parse(query);
  const [customers,groups]=await Promise.all([
    prisma.customer.findMany({where:{teamId,archivedAt:null},select:{id:true,name:true,tier:true,arr:true},orderBy:{name:"asc"}}),
    prisma.customerRequest.groupBy({by:["customerId","issueId","projectId"],
    where:{...scope,archivedAt:null,priority:filters.priority,status:filters.status,
      customer:{teamId,archivedAt:null,id:filters.customer||undefined,tier:filters.tier||undefined,arr:{gte:filters.minArr}},
      ...(projects?{OR:[{projectId:{not:null}},{issue:{projectId:{not:null}}}]}:{issueId:{not:null}})},
      _min:{createdAt:true},_count:{_all:true}})
  ]);
  const accounts=new Map(customers.map(c=>[c.id,c]));
  const tiers=[...new Set(customers.map(c=>c.tier).filter(Boolean))].sort();
  const issues=await prisma.issue.findMany({where:{teamId,archivedAt:null,requests:{some:{...scope,archivedAt:null}}},select:{id:true,number:true,title:true,status:true,priority:true,projectId:true}});
  const issueById=new Map(issues.map(i=>[i.id,i]));
  const items:DemandIssue[]=projects?(await prisma.project.findMany({where:{archivedAt:null,OR:[{teamId},{contributors:{some:{teamId}}}]},select:{id:true,name:true,status:true}})).map(p=>({id:p.id,title:p.name,status:p.status,number:null})):issues;
  const rows=rankDemand(groups.flatMap(g=>{
   const c=accounts.get(g.customerId);
   const issue=g.issueId?issueById.get(g.issueId):null;
   if(!c||!g._min.createdAt||(g.issueId&&!issue))return [];
   return [{customerId:c.id,customerName:c.name,customerArr:c.arr,customerTier:c.tier,issueId:projects?g.projectId??issue?.projectId??null:g.issueId,createdAt:g._min.createdAt,count:g._count._all}]
  }),items,{includeClosed:query.closed==="1",sort:query.sort==="revenue"?"revenue":"customers"}).filter(row=>row.customerCount>=filters.minCustomers);
  const field="block w-full rounded-md border border-separator bg-background px-2 py-1.5 text-sm text-foreground";
  const byRevenue = query.sort === "revenue";
  const link = (toggle: "sort" | "closed") => {
    const params = new URLSearchParams();
    for(const key of ["group","customer","tier","priority","status","minArr","minCustomers"]){const v=query[key];if(typeof v==="string"&&v)params.set(key,v)}
    const closed =
      toggle === "closed" ? query.closed !== "1" : query.closed === "1";
    const revenue = toggle === "sort" ? !byRevenue : byRevenue;

    if (closed) params.set("closed", "1");
    if (revenue) params.set("sort", "revenue");
    const text = params.toString();

    return `/t/${teamSlug}/customers/demand${text ? `?${text}` : ""}`;
  };

  return (
    <div className="flex min-h-full flex-col">
      <ViewToolbar
        actions={
          <div className="flex flex-wrap items-center gap-1.5">
            <NextLink
              className="inline-flex h-7 items-center rounded-md border border-separator bg-surface px-2.5 text-[12px] font-medium text-foreground transition-colors hover:bg-default"
              href={`/t/${teamSlug}/customers`}
            >
              ← Customers
            </NextLink>
            <NextLink
              className="inline-flex h-7 items-center rounded-md border border-separator bg-surface px-2.5 text-[12px] font-medium text-foreground transition-colors hover:bg-default"
              href={link("sort")}
            >
              {byRevenue ? "Rank by customers" : "Rank by revenue"}
            </NextLink>
            <NextLink
              className="inline-flex h-7 items-center rounded-md border border-separator bg-surface px-2.5 text-[12px] font-medium text-foreground transition-colors hover:bg-default"
              href={link("closed")}
            >
              {query.closed === "1"
                ? "Hide finished work"
                : "Include finished work"}
            </NextLink>
          </div>
        }
        description={(projects?"Projects":"Issues")+" ranked by "+(byRevenue?"annual revenue":"distinct customers")+". Each customer counts once per row."}
        title="Customer demand"
      />
      <div className="mx-auto w-full max-w-5xl flex-1 px-4 py-6 md:px-6">
        <form method="get" className="mb-4 grid grid-cols-2 items-end gap-3 rounded-lg border border-separator bg-surface p-3 text-xs md:grid-cols-4">
        {byRevenue&&<input type="hidden" name="sort" value="revenue"/>}
        {query.closed==="1"&&<input type="hidden" name="closed" value="1"/>}
        <label>Group by<select name="group" defaultValue={projects?"projects":"issues"} className={field}><option value="issues">Issue</option><option value="projects">Project</option></select></label>
        <label>Customer<select name="customer" defaultValue={filters.customer} className={field}><option value="">All customers</option>{customers.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <label>Tier<select name="tier" defaultValue={filters.tier} className={field}><option value="">All tiers</option>{tiers.map(t=><option key={t}>{t}</option>)}</select></label>
        <label>Request priority<select name="priority" defaultValue={filters.priority??""} className={field}><option value="">Any priority</option>{priorities.map(p=><option key={p} value={p}>{p.toLowerCase()}</option>)}</select></label>
        <label>Request status<select name="status" defaultValue={filters.status??""} className={field}><option value="">Any status</option>{REQUEST_STATUSES.map(p=><option key={p} value={p}>{p.toLowerCase().replaceAll("_"," ")}</option>)}</select></label>
        <label>Minimum account ARR<input className={field} type="number" name="minArr" min={0} max={2147483647} defaultValue={filters.minArr}/></label>
        <label>Minimum customers<input className={field} type="number" min={1} name="minCustomers" defaultValue={filters.minCustomers}/></label>
        <div className="flex items-center gap-3"><button className="rounded-md bg-accent px-3 py-2 text-accent-foreground">Apply</button><NextLink className="text-muted hover:underline" href={"/t/"+teamSlug+"/customers/demand"}>Reset</NextLink></div>
        </form>
        {rows.length === 0 ? (
          <EmptyState
            action={
              <NextLink
                className="inline-flex h-8 items-center rounded-md border border-separator bg-surface px-3 text-[12px] font-medium text-foreground transition-colors hover:bg-default"
                href={`/t/${teamSlug}/customers`}
              >
                Go to Customers
              </NextLink>
            }
            description="Change the filters or link a request to an issue or project."
            title="No matching demand"
          />
        ) : (
          <ul className="divide-y divide-separator rounded-xl border border-separator bg-overlay text-[13px] shadow-sm">
            {rows.map((row) => (
              <li
                key={row.issue.id}
                className="flex flex-wrap items-center gap-3 px-4 py-2.5"
              >
                <span className="w-24 shrink-0 text-center">
                  <span className="text-lg font-semibold">
                    {row.customerCount}
                  </span>
                  <span className="block text-[11px] text-muted">
                    customer{row.customerCount === 1 ? "" : "s"}
                  </span>
                </span>
                <div className="min-w-0 flex-1">
                  <NextLink
                    className="font-medium hover:text-accent"
                    href={projects?"/t/"+teamSlug+"/projects/"+row.issue.id:`/t/${teamSlug}/issues/${row.issue.number}`}
                  >
                    <span className="font-mono text-[11px] text-muted">
                      {row.issue.number===null?"Project":issueKeyFor(teamCtx.team, row.issue.number)}
                    </span>{" "}
                    {row.issue.title}
                  </NextLink>
                  <p className="truncate text-[12px] text-muted">
                    {row.customers
                      .slice(0, 6)
                      .map((c) => {
                        const label = c.tier ? `${c.name} (${c.tier})` : c.name;

                        return c.asks > 1 ? `${label} ×${c.asks}` : label;
                      })
                      .join(", ")}
                    {row.customers.length > 6
                      ? ` +${row.customers.length - 6} more`
                      : ""}
                    {" · "}
                    {row.requestCount} request
                    {row.requestCount === 1 ? "" : "s"}, oldest{" "}
                    {row.oldestAsk.toISOString().slice(0, 10)}
                  </p>
                </div>
                <span
                  className="w-16 text-right text-[12px] text-muted"
                  title="Annual revenue of the customers asking"
                >
                  {formatArr(row.totalArr)}
                </span>
                <span className="text-[12px] text-muted">
                  {row.issue.status.replace("_", " ").toLowerCase()}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
