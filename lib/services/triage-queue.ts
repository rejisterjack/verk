import type { Role } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/errors";
import { assertRole } from "@/lib/roles";
import { logger } from "@/lib/logger";
import { rotationSchema, dutyOrder, queueClock,snoozeUntil, type DutyTeam } from "@/lib/triage-clock";
import { z } from "zod";
import { teamKeyNames } from "@/lib/team-key";
import { recordDomainEvent } from "./domain-events";
import { dispatchDomainEvent } from "./event-handlers";
import { discussionScope } from "./guest-scope";
import { filterUnmuted } from "./notifications";

export async function saveRotation(teamId:string,userId:string,role:Role,input:unknown) {
  assertRole(role,"ADMIN");
  const rotation = rotationSchema.parse(input);
  const ids = new Set(rotation.people);
  if (rotation.overrideId) ids.add(rotation.overrideId);
  const event = await prisma.$transaction(async tx=>{
    const count = await tx.membership.count({where:{teamId,userId:{in:[...ids]},role:{not:"GUEST"},user:{disabled:false}}});
    if (count !== ids.size) throw new AuthError("Choose active team members", "BAD_REQUEST",400);
    await tx.team.update({where:{id:teamId},data:{triageRotation:rotation}});
    return recordDomainEvent({teamId,type:"triage.rotation.updated",actorId:userId,resourceType:"team",resourceId:teamId,payload:rotation},tx);
  });
  await dispatchDomainEvent({event});
}

export async function dutyOwner(team:DutyTeam & {id:string},now=new Date()) {
  const ordered = dutyOrder(team,now);
  if (!ordered.length) return null;
  const active = await prisma.membership.findMany({
    where:{teamId:team.id,userId:{in:ordered},role:{not:"GUEST"},user:{disabled:false}},
    select:{userId:true},
  });
  const available = new Set(active.map(m=>m.userId));
  return ordered.find(id=>available.has(id)) ?? null;
}

const revision=z.number().int().nonnegative();
const decision=z.discriminatedUnion("action",[
  z.object({action:z.literal("accept"),revision}).strict(),
  z.object({action:z.literal("decline"),revision}).strict(),
  z.object({action:z.literal("duplicate"),revision,canonical:z.string().trim().min(1).max(160)}).strict(),
  z.object({action:z.literal("snooze"),revision,until:z.union([z.enum(["1h","1d","1w"]),z.iso.datetime({offset:true})])}).strict(),
]);

export async function decideTriage(teamId:string,issueId:string,userId:string,role:Role,input:unknown) {
  assertRole(role,"MEMBER");
  const data=decision.parse(input);
  const scope=await discussionScope(teamId,userId,role);
  const current=await prisma.issue.findFirst({
    where:{...scope,id:issueId,revision:data.revision,assigneeId:null,status:"BACKLOG",archivedAt:null,
      triageAt:{lte:new Date()},team:{triageEnabled:true,memberships:{some:{userId,role:{not:"GUEST"},user:{disabled:false}}}}},
    select:{team:{select:{timezone:true,key:true,slug:true,keyAliases:{select:{key:true}}}}},
  });
  if(!current) throw new AuthError("This triage item changed. Refresh the queue.","CONFLICT",409);
  if(data.action==="snooze"){
    const until=data.until.includes("T") ? new Date(data.until) : snoozeUntil(data.until,current.team.timezone);
    await snoozeQueueItem(teamId,issueId,until,userId,role,data.revision);
  } else if(data.action==="duplicate"){
    const match=/^(?:(.+)-)?([1-9]\d*)$/.exec(data.canonical);
    const number=Number(match?.[2]);
    if(!match || number>2147483647 || (match[1] && !teamKeyNames(current.team).some(key=>key.toLowerCase()===match[1]!.toLowerCase())))
      throw new AuthError("Choose an issue in this team","BAD_REQUEST",400);
    const target=await prisma.issue.findFirst({where:{...scope,number,archivedAt:null},select:{id:true}});
    if(!target) throw new AuthError("Canonical issue unavailable","NOT_FOUND",404);
    const {addRelation}=await import("./relations");
    await addRelation(teamId,issueId,{type:"DUPLICATE",toIssueId:target.id},userId,undefined,{role,triageRevision:data.revision});
  } else {
    const {updateIssue}=await import("./issues");
    await updateIssue(teamId,issueId,{status:data.action==="accept"?"TODO":"CANCELLED",revision:data.revision},role,userId,undefined,undefined,data.action);
  }
  return {issueId,action:data.action};
}

export async function snoozeQueueItem(teamId:string,issueId:string,until:Date,userId:string,role:Role,expectedRevision?:number) {
  assertRole(role,"MEMBER");
  const now = new Date();
  if (!Number.isFinite(until.getTime()) || until<=now) throw new AuthError("Choose a future time","BAD_REQUEST",400);
  const scope = await discussionScope(teamId,userId,role);
  const event = await prisma.$transaction(async tx=>{
    const issue = await tx.issue.findFirst({
      where:{...scope,id:issueId,revision:expectedRevision,status:"BACKLOG",assigneeId:null,archivedAt:null,triageAt:{lte:now},team:{triageEnabled:true}},
      include:{team:true},
    });
    if (!issue) throw new AuthError("Issue is no longer in triage","CONFLICT",409);
    const saved = await tx.issue.updateMany({
      where:{id:issueId,teamId,revision:issue.revision,triageAt:issue.triageAt,team:{triageEnabled:true}},
      data:{triageAt:until,triageSnoozedAt:now,triageElapsedHours:queueClock(issue.team,issue,now).hours,revision:{increment:1}},
    });
    if (!saved.count) throw new AuthError("The issue changed","CONFLICT",409);
    return recordDomainEvent({teamId,actorId:userId,resourceId:issueId,resourceType:"issue",type:"triage.snoozed",payload:{until}},tx);
  });
  await dispatchDomainEvent({event});
}

export async function processTriage(now=new Date()) {
  const teams = await prisma.team.findMany({where:{triageEnabled:true}, select:{
    id:true,triageRotation:true,triageOwnerId:true,timezone:true,slaHours:true,slaWeekdays:true,slaStartHour:true,slaEndHour:true,
  }});
  let escalated = 0, awakened = 0;
  for (const team of teams) {
    const owner = await dutyOwner(team,now);
    const notify = owner && (await filterUnmuted([owner],"REMINDER")).length ? owner : null;
    let after:string|undefined;
    for (;;) {
      const rows: {id:string;title:string;revision:number;triageAt:Date|null;priority:string;triageElapsedHours:number;triageSnoozedAt:Date|null;triageEscalatedAt:Date|null}[] =
        await prisma.issue.findMany({
          where:{teamId:team.id,triageAt:{lte:now},archivedAt:null,status:"BACKLOG",assigneeId:null,id:after?{gt:after}:undefined,
            OR:[{triageSnoozedAt:{not:null}},...(team.slaHours && owner ? [{triageEscalatedAt:null}] : [])]},
          select:{id:true,title:true,revision:true,triageAt:true,priority:true,triageElapsedHours:true,triageSnoozedAt:true,triageEscalatedAt:true},
          orderBy:{id:"asc"},take:200,
        });
      if (!rows.length) break;
      after = rows[rows.length-1]!.id;
      for (const issue of rows) {
        try {
          const escalate = !!owner && !issue.triageEscalatedAt && queueClock(team,issue,now).breached;
          if (!issue.triageSnoozedAt && !escalate) continue;
          const result = await prisma.$transaction(async tx=>{
            const saved = await tx.issue.updateMany({
              where:{id:issue.id,teamId:team.id,team:{triageEnabled:true},revision:issue.revision,
                archivedAt:null,triageAt:issue.triageAt,triageEscalatedAt:issue.triageEscalatedAt,triageSnoozedAt:issue.triageSnoozedAt},
              data:{triageSnoozedAt:null,triageEscalatedAt:escalate?now:undefined,revision:{increment:1}},
            });
            if (!saved.count) return null;
            const events = [];
            for (const type of [...(issue.triageSnoozedAt?["triage.awakened"]:[]),...(escalate?["triage.escalated"]:[])]) {
              events.push(await recordDomainEvent({teamId:team.id,resourceType:"issue",resourceId:issue.id,
                type,payload:{owner,priority:issue.priority,reason:type.endsWith("awakened")?"timer":"sla"}},tx));
            }
            if (escalate && notify) {
              const member = await tx.membership.findFirst({where:{teamId:team.id,userId:notify,user:{disabled:false},role:{not:"GUEST"}}});
              const permitted = member && await tx.issue.count({where:{id:issue.id,OR:[
                {visibility:"TEAM"},{creatorId:notify},{readers:{some:{userId:notify}}},
                ...(["ADMIN","OWNER"].includes(member.role)?[{id:issue.id}]:[]),
              ]}});
              if (permitted) await tx.notification.create({data:{
                userId:notify,teamId:team.id,issueId:issue.id,type:"REMINDER",title:"Triage SLA exceeded: "+issue.title,
                body:"Review this issue in Triage.",
              }});
            }
            return events;
          });
          if (!result) continue;
          for (const event of result) await dispatchDomainEvent({event});
          if (issue.triageSnoozedAt) awakened++;
          if (escalate) escalated++;
        } catch(error) { logger.error("triage.process.failed",{issueId:issue.id,teamId:team.id},error); }
      }
    }
  }
  return {escalated,awakened};
}
