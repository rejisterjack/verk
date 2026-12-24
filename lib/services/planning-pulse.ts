import { fromDate } from "@internationalized/date";
import { prisma } from "@/lib/db";
import { safeTimeZone } from "@/lib/cycle-schedule";
import { planningVisibility } from "./planning-visibility";
import { initiativeDiff } from "./portfolio-snapshots";
import { onTeam } from "./effective-access";

// The recap is a time window on the same delivery ledger. No duplicate notifications.
export async function planningPulse(teamId:string,userId:string,weekly:boolean,page:number,now=new Date()) {
  const member = await prisma.membership.findFirst({
    where:{teamId,userId,user:{disabled:false},role:{not:"GUEST"}},
    select:{team:{select:{timezone:true}}},
  });
  if (!member) return [];
  const local = fromDate(now,safeTimeZone(member.team.timezone));
  const start = local.subtract({days:6}).set({hour:0,minute:0,second:0,millisecond:0}).toDate();
  const author = {select:{name:true,email:true}};
  const rows = await prisma.notification.findMany({
    where:{teamId,userId,type:"SUBSCRIBED",planningPath:{not:null},
      AND:[planningVisibility([teamId])],createdAt:weekly?{gte:start,lte:now}:undefined},
    include:{
      projectUpdate:{include:{author,project:{select:{name:true}}}},
      initiativeUpdate:{include:{author,initiative:{select:{name:true}}}},
    },
    orderBy:[{createdAt:"desc"},{id:"desc"}], skip:page*20,take:21,
  });
  return Promise.all(rows.map(async notice=>{
    const update = notice.projectUpdate ?? notice.initiativeUpdate!;
    const previous = {archivedAt:null,OR:[{createdAt:{lt:update.createdAt}},{createdAt:update.createdAt,id:{lt:update.id}}]};
    const orderBy = [{createdAt:"desc" as const},{id:"desc" as const}];
    const earlier = "projectId" in update
      ? await prisma.projectUpdate.findFirst({where:{...previous,projectId:update.projectId},orderBy,select:{health:true}})
      : await prisma.initiativeUpdate.findFirst({where:{...previous,initiativeId:update.initiativeId},orderBy,select:{health:true}});
    const summary = "initiativeId" in update ? await initiativeDiff(update,onTeam(teamId)) : null;
    const health = update.health.toLowerCase().replaceAll("_"," ");
    const change = earlier && earlier.health !== update.health ? earlier.health.toLowerCase().replaceAll("_"," ")+" to "+health : health;
    return {
      id:notice.planningEventKey ?? notice.id,
      kind:"planning" as const,
      at:update.createdAt,
      title:"project" in update ? update.project.name : update.initiative.name,
      href:("projectId" in update ? "/projects/"+update.projectId : "/initiatives/"+update.initiativeId+"/updates")+"#"+update.id,
      detail:(update.author.name ?? update.author.email)+" - "+change,
      body:update.body,
      changes:summary?.projects.map(p=>p.name+" ("+(p.from ?? "Added")+" to "+(p.to ?? "Removed")+")") ?? [],
    };
  }));
}
