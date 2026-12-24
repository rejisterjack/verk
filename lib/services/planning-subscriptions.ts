import type { Role, PlanningSubscription, DomainEvent } from "@/lib/generated/prisma/client";
import { fromDate, parseDate, toCalendarDate, toZoned, toCalendarDateTime, Time } from "@internationalized/date";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/errors";
import { assertRole } from "@/lib/roles";
import { safeTimeZone } from "@/lib/cycle-schedule";
import { logger } from "@/lib/logger";
import { filterUnmuted } from "./notifications";
import { initiativeScope } from "./initiative-updates";
import { recordDomainEvent } from "./domain-events";
import { dispatchDomainEvent } from "./event-handlers";
import { onTeam } from "./effective-access";

export type UpdateTarget = {kind:"project"|"initiative"; id:string};
type Actor = {userId:string; role:Role};
const target = (r:UpdateTarget) => r.kind === "project" ? {projectId:r.id} : {initiativeId:r.id};
const link = (r:UpdateTarget) => r.kind === "project" ? "/projects/"+r.id+"#updates" : "/initiatives/"+r.id+"/updates";
const prefs = z.object({
  following:z.boolean(), intervalWeeks:z.number().int().min(1).max(52).nullable(),
  nextAt:z.union([z.iso.date(),z.iso.datetime({offset:true}),z.date()]).nullish(),
}).strict();

async function check(teamId:string,actor:Actor,resource:UpdateTarget) {
  assertRole(actor.role,"MEMBER");
  const membership = await prisma.membership.findFirst({
    where:{teamId,userId:actor.userId,user:{disabled:false},role:{not:"GUEST"}},
    select:{team:{select:{timezone:true}}},
  });
  if (!membership) throw new AuthError("Membership required","FORBIDDEN",403);
  const exists = resource.kind === "project"
    ? await prisma.project.count({where:{id:resource.id,...onTeam(teamId),archivedAt:null}})
    : await prisma.initiative.count({where:{id:resource.id,...await initiativeScope(teamId,actor)}});
  if (!exists) throw new AuthError("Planning record not found","NOT_FOUND",404);
  return safeTimeZone(membership.team.timezone);
}

export function planningDay(now:Date,zone:string) {
  return toCalendarDate(fromDate(now,safeTimeZone(zone))).toString();
}

export async function updatePreferences(teamId:string,actor:Actor,resource:UpdateTarget) {
  await check(teamId,actor,resource);
  return prisma.planningSubscription.findFirst({
    where:{userId:actor.userId,...target(resource)}, select:{following:true,intervalWeeks:true,nextAt:true},
  });
}

export async function setUpdatePreferences(teamId:string, actor:Actor, resource:UpdateTarget, input:unknown) {
  const zone = await check(teamId,actor,resource);
  const {following, intervalWeeks, nextAt} = prefs.parse(input);
  const now = new Date();
  const today = planningDay(now,zone);
  const requested = typeof nextAt === "string" && nextAt.length === 10
    ? toZoned(toCalendarDateTime(parseDate(nextAt),new Time(9)),zone).toDate()
    : nextAt ? new Date(nextAt) : null;
  if (requested && intervalWeeks && planningDay(requested,zone) < today)
    throw new AuthError("Choose today or a future date","BAD_REQUEST",400);
  const due = intervalWeeks ? requested ?? fromDate(now,zone).add({weeks:intervalWeeks}).toDate() : null;
  const userId = actor.userId;
  const result = await prisma.$transaction(async tx => {
    const where = resource.kind === "project" ? {userId_projectId:{userId,projectId:resource.id}}
      : {userId_initiativeId:{userId,initiativeId:resource.id}};
    const previous = await tx.planningSubscription.findUnique({where});
    const followedAt = following ? (previous?.following ? previous.followedAt ?? previous.createdAt : now) : null;
    const values = {teamId,following,followedAt,intervalWeeks,nextAt:due};
    const saved = await tx.planningSubscription.upsert({where,
      create:{userId,...target(resource),...values},update:values});
    const event = await recordDomainEvent({teamId,actorId:userId,resourceType:"planningSubscription",
      resourceId:saved.id,type:"planningSubscription.updated",payload:{...target(resource),following,intervalWeeks}},tx);
    return {saved,event};
  });
  await dispatchDomainEvent({event:result.event});
  return result.saved;
}

// A single inbox notice is the source of the live feed and its weekly recap.
// Edits refresh the original notice in place. Restoration never publishes a new one.
export async function distributeUpdate(event:DomainEvent) {
  if (!event.resourceId) return;
  const isProject = event.type.startsWith("projectUpdate.");
  const fields = {authorId:true,health:true,createdAt:true,archivedAt:true,author:{select:{name:true,email:true}}} as const;
  const update = isProject
    ? await prisma.projectUpdate.findFirst({
        where:{id:event.resourceId,project:{...onTeam(event.teamId),archivedAt:null}},
        select:{...fields,projectId:true,project:{select:{name:true}}},
      })
    : await prisma.initiativeUpdate.findFirst({
        where:{id:event.resourceId,initiative:{teamId:event.teamId}},
        select:{...fields,initiativeId:true,initiative:{select:{name:true}}},
      });
  if (!update || update.archivedAt) return;
  const resource:UpdateTarget = "projectId" in update
    ? {kind:"project",id:update.projectId} : {kind:"initiative",id:update.initiativeId};
  const name = "project" in update ? update.project.name : update.initiative.name;
  const ref = isProject ? {projectUpdateId:event.resourceId} : {initiativeUpdateId:event.resourceId};
  const message = { title:name+" - "+update.health.toLowerCase().replaceAll("_"," "),
    body:(update.author.name ?? update.author.email)+" posted a "+resource.kind+" update." };
  if (event.type.endsWith(".updated")) {
    await prisma.notification.updateMany({where:ref,data:message});
    return;
  }
  const rows = await prisma.planningSubscription.findMany({
    where:{...target(resource),userId:{not:update.authorId},following:true,followedAt:{lte:update.createdAt},
      membership:{role:{not:"GUEST"},user:{disabled:false}}},
    select:{id:true,userId:true,teamId:true,membership:{select:{team:{select:{workspaceId:true}}}}},
  });
  const allowed = new Set(await filterUnmuted(rows.map(r=>r.userId),"SUBSCRIBED"));
  const recipients = rows.filter(row=>allowed.has(row.userId));
  if (!recipients.length) return;
  const teams = await prisma.team.findMany({
    where:{id:{in:recipients.map(r=>r.teamId)}},select:{id:true,workspaceId:true},
  });
  const authorized = new Set<string>();
  if (resource.kind === "project") {
    const project = await prisma.project.findUnique({
      where:{id:resource.id},select:{teamId:true,contributors:{select:{teamId:true}}},
    });
    if (!project) return;
    authorized.add(project.teamId);
    for (const link of project.contributors) authorized.add(link.teamId);
  } else {
    const initiative = await prisma.initiative.findUnique({
      where:{id:resource.id},select:{workspaceId:true,teamId:true},
    });
    if (!initiative) return;
    authorized.add(initiative.teamId);
    for (const team of teams) if (team.workspaceId === initiative.workspaceId) authorized.add(team.id);
  }
  const data = recipients.filter(r=>authorized.has(r.teamId)).map(({id,userId,teamId})=>({
    userId,teamId,...message,...ref,type:"SUBSCRIBED" as const,planningSubscriptionId:id,
    planningPath:link(resource),planningEventKey:event.id+":"+userId,
  }));
  if (data.length) await prisma.notification.createMany({data,skipDuplicates:true});
}

async function remind(row:PlanningSubscription,now:Date,zone:string) {
  if (!row.intervalWeeks || !row.nextAt) return 0;
  const due = row.nextAt;
  const weeks = row.intervalWeeks;
  const local = fromDate(due,safeTimeZone(zone));
  const elapsed = Math.max(0,Math.floor((now.getTime()-due.getTime())/(weeks*604800000)));
  let current = local.add({weeks:weeks*elapsed});
  if (current.toDate()>now) current = current.subtract({weeks});
  if (current.add({weeks}).toDate()<=now) current = current.add({weeks});
  const nextAt = current.add({weeks}).toDate();
  const resource:UpdateTarget = row.projectId ? {kind:"project",id:row.projectId} : {kind:"initiative",id:row.initiativeId!};
  const allowed = (await filterUnmuted([row.userId],"REMINDER")).length>0;
  return prisma.$transaction(async tx=>{
    const claim = await tx.planningSubscription.updateMany({
      where:{id:row.id,nextAt:due,updatedAt:row.updatedAt},data:{nextAt},
    });
    if (!claim.count || !allowed) return 0;
    const member = await tx.membership.findFirst({
      where:{userId:row.userId,teamId:row.teamId,user:{disabled:false},role:{not:"GUEST"}},
      select:{team:{select:{workspaceId:true}}},
    });
    if (!member) return 0;
    const recent = {where:{archivedAt:null,createdAt:{gte:current.subtract({weeks}).toDate()}},take:1,select:{id:true}};
    const active = row.projectId
      ? await tx.project.findFirst({where:{id:row.projectId,...onTeam(row.teamId),archivedAt:null,status:{notIn:["COMPLETED","CANCELLED"]}},select:{name:true,updates:recent}})
      : await tx.initiative.findFirst({where:{id:row.initiativeId!,OR:[{teamId:row.teamId},{workspaceId:member.team.workspaceId}]},select:{name:true,updates:recent}});
    if (!active || active.updates.length) return 0;
    const created = await tx.notification.createMany({data:[{
      userId:row.userId,teamId:row.teamId,type:"REMINDER",title:"Post a status update for "+active.name,
      body:"No update was posted this period.",planningSubscriptionId:row.id,planningPath:link(resource),
      planningEventKey:row.id+":"+current.toDate().toISOString(),
    }],skipDuplicates:true});
    return created.count;
  });
}

export async function sendPlanningReminders(now=new Date()) {
  let sent = 0;
  let after:string|undefined;
  for (;;) {
    const batch: (PlanningSubscription & {membership:{team:{timezone:string}}})[] = await prisma.planningSubscription.findMany({
      where:{nextAt:{lte:now},intervalWeeks:{not:null},id:after?{gt:after}:undefined},orderBy:{id:"asc"},take:100,
      include:{membership:{select:{team:{select:{timezone:true}}}}},
    });
    if (!batch.length) break;
    for (const row of batch) {
      try { sent += await remind(row,now,row.membership.team.timezone); }
      catch(error) { logger.error("planning.reminder.failed",{subscriptionId:row.id},error); }
    }
    after = batch[batch.length-1]!.id;
  }
  return sent;
}
