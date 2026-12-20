import type {Role,PlanningSubscription,DomainEvent} from "@/lib/generated/prisma/client";
import {z} from "zod";
import {prisma} from "@/lib/db";
import {AuthError} from "@/lib/errors";
import {assertRole} from "@/lib/roles";
import {logger} from "@/lib/logger";
import {filterUnmuted} from "./notifications";
import {initiativeScope} from "./initiative-updates";
import {recordDomainEvent} from "./domain-events";
import {dispatchDomainEvent} from "./event-handlers";
import { onTeam } from "@/lib/services/effective-access";

export type UpdateTarget={kind:"project"|"initiative";id:string};
type Actor={userId:string;role:Role};
const week=7*86400000;
const target=(r:UpdateTarget)=>r.kind==="project"?{projectId:r.id}:{initiativeId:r.id};
const link=(r:UpdateTarget)=>r.kind==="project"?"/projects/"+r.id+"#updates":"/initiatives/"+r.id+"/updates";
const prefs=z.object({following:z.boolean(),intervalWeeks:z.number().int().min(1).max(52).nullable(),nextAt:z.coerce.date().nullable().optional()}).strict();
async function check(teamId:string,actor:Actor,resource:UpdateTarget){
 assertRole(actor.role,"MEMBER");
 const exists=resource.kind==="project"?await prisma.project.count({where:{id:resource.id,...onTeam(teamId),archivedAt:null}}):
 await prisma.initiative.count({where:{id:resource.id,...await initiativeScope(teamId,actor)}});
 if(!exists)throw new AuthError("Planning record not found","NOT_FOUND",404)
}
export async function updatePreferences(teamId:string,actor:Actor,resource:UpdateTarget){
 await check(teamId,actor,resource);
 return prisma.planningSubscription.findFirst({where:{userId:actor.userId,...target(resource)},select:{following:true,intervalWeeks:true,nextAt:true}})
}
export async function setUpdatePreferences(teamId:string,actor:Actor,resource:UpdateTarget,input:unknown){
 await check(teamId,actor,resource);
 const {following,intervalWeeks,nextAt}=prefs.parse(input);
 const now=new Date();
 if(nextAt&&intervalWeeks&&nextAt.toISOString().slice(0,10)<now.toISOString().slice(0,10))throw new AuthError("Choose today or a future date","BAD_REQUEST",400);
 const due=intervalWeeks?nextAt??new Date(now.getTime()+week*intervalWeeks):null;
 const values={teamId,following,intervalWeeks,nextAt:due};
 const userId=actor.userId;
 const result=await prisma.$transaction(async tx=>{
 const saved=await tx.planningSubscription.upsert({where:resource.kind==="project"?{userId_projectId:{userId,projectId:resource.id}}:{userId_initiativeId:{userId,initiativeId:resource.id}},
 create:{userId,...target(resource),...values},update:values});
 const event=await recordDomainEvent({teamId,actorId:userId,resourceType:"planningSubscription",resourceId:saved.id,type:"planningSubscription.updated",payload:{...target(resource),following,intervalWeeks}},tx);
 return {saved,event}
 });
 await dispatchDomainEvent({event:result.event});
 return result.saved;
}
export async function distributeUpdate(event:DomainEvent){
 if(!event.resourceId)return;
 const project=event.type==="projectUpdate.created";
 const update=project?await prisma.projectUpdate.findFirst({where:{id:event.resourceId,project:{teamId:event.teamId,archivedAt:null},archivedAt:null},select:{projectId:true,authorId:true,health:true,project:{select:{name:true}}}}):
 await prisma.initiativeUpdate.findFirst({where:{id:event.resourceId,initiative:{teamId:event.teamId},archivedAt:null},select:{initiativeId:true,authorId:true,health:true,initiative:{select:{name:true}}}});
 if(!update)return;
 const resource:UpdateTarget="projectId" in update?{kind:"project",id:update.projectId}:{kind:"initiative",id:update.initiativeId};
 const name="project" in update?update.project.name:update.initiative.name;
 const rows=await prisma.planningSubscription.findMany({where:{...target(resource),userId:{not:update.authorId},following:true,
 membership:{role:{not:"GUEST"},user:{disabled:false}}},select:{userId:true,teamId:true}});
 const allowed=new Set(await filterUnmuted(rows.map(r=>r.userId),"SUBSCRIBED"));
 const recipients=rows.filter(r=>allowed.has(r.userId));
 if(recipients.length)await prisma.notification.createMany({data:recipients.map(({userId,teamId})=>({
 userId,teamId,type:"SUBSCRIBED" as const,title:name+" · "+update.health.toLowerCase().replaceAll("_"," "),
 body:"A new "+resource.kind+" update is available.",planningPath:link(resource),planningEventKey:event.id+":"+userId
 })),skipDuplicates:true})
}
async function remind(row:PlanningSubscription,now:Date){
 if(!row.intervalWeeks||!row.nextAt)return 0;
 const due=row.nextAt;
 const period=row.intervalWeeks*week;
 const nextAt=new Date(due.getTime()+(Math.floor((now.getTime()-due.getTime())/period)+1)*period);
 const resource:UpdateTarget=row.projectId?{kind:"project",id:row.projectId}:{kind:"initiative",id:row.initiativeId!};
 const allowed=(await filterUnmuted([row.userId],"REMINDER")).length>0;
 return prisma.$transaction(async tx=>{
 const claim=await tx.planningSubscription.updateMany({where:{id:row.id,nextAt:due,updatedAt:row.updatedAt},data:{nextAt}});
 if(!claim.count||!allowed)return 0;
 const member=await tx.membership.findFirst({where:{userId:row.userId,teamId:row.teamId,user:{disabled:false},role:{not:"GUEST"}},select:{team:{select:{workspaceId:true}}}});
 if(!member)return 0;
 const recent={where:{archivedAt:null,createdAt:{gte:new Date(due.getTime()-period)}},take:1,select:{id:true}};
 const active=row.projectId?await tx.project.findFirst({where:{id:row.projectId,...onTeam(row.teamId),archivedAt:null,status:{notIn:["COMPLETED","CANCELLED"]}},select:{name:true,updates:recent}}):
 await tx.initiative.findFirst({where:{id:row.initiativeId!,OR:[{teamId:row.teamId},...(member.team.workspaceId?[{workspaceId:member.team.workspaceId}]:[])]},select:{name:true,updates:recent}});
 if(!active||active.updates.length)return 0;
 const created=await tx.notification.createMany({data:[{userId:row.userId,teamId:row.teamId,type:"REMINDER",title:"Post a status update for "+active.name,
 body:"No update was posted this period.",planningPath:link(resource),planningEventKey:row.id+":"+due.toISOString()}],skipDuplicates:true});
 return created.count
 })
}
export async function sendPlanningReminders(now=new Date()){
 let sent=0;
 let after:string|undefined;
 for(;;){
 const batch:PlanningSubscription[]=await prisma.planningSubscription.findMany({where:{nextAt:{lte:now},intervalWeeks:{not:null},id:after?{gt:after}:undefined},orderBy:{id:"asc"},take:100});
 if(!batch.length)break;
 for(const row of batch){
 try{sent+=await remind(row,now)}catch(error){logger.error("planning.reminder.failed",{subscriptionId:row.id},error)}
 }
 after=batch[batch.length-1]!.id;
 }
 return sent
}
