import {revalidatePath} from "next/cache";
import {notFound} from "next/navigation";
import {requireTeamBySlug} from "@/lib/rbac";
import {planningDay,setUpdatePreferences,updatePreferences,type UpdateTarget} from "@/lib/services/planning-subscriptions";
export async function PlanningUpdatePreferences({resource,teamId,teamSlug}:{resource:UpdateTarget;teamId:string;teamSlug:string}){
 const session=await requireTeamBySlug(teamSlug,"MEMBER");
 if(session.team.id!==teamId)notFound();
 const prefs=await updatePreferences(teamId,{role:session.membership.role,userId:session.user.id},resource);
 const zone=session.team.timezone;
 const today=planningDay(new Date(),zone);
 const next=prefs?.nextAt?planningDay(prefs.nextAt,zone):null;
 async function save(data:FormData){
 "use server";
 const actor=await requireTeamBySlug(teamSlug,"MEMBER");
 if(actor.team.id!==teamId)notFound();
 const intervalWeeks=Number(data.get("intervalWeeks"))||null;
 await setUpdatePreferences(teamId,{role:actor.membership.role,userId:actor.user.id},resource,{
 following:data.has("following"),intervalWeeks,nextAt:intervalWeeks&&data.get("nextAt")||null
 });
 revalidatePath("/t/"+teamSlug+(resource.kind==="project"?"/projects/"+resource.id:"/initiatives/"+resource.id+"/updates"))
 }
 const field="block w-full rounded-md border border-separator bg-background p-2";
 return <details className="my-3 rounded-lg border border-separator bg-surface p-3 text-sm">
 <summary className="cursor-pointer">{prefs?.following?"Following updates":"Follow updates"}{next?" · Next reminder "+next:" · Set a reminder"}</summary>
 <form action={save} className="mt-3 space-y-3" key={String(prefs?.following)+next+prefs?.intervalWeeks}>
 <label className="flex items-center gap-2"><input name="following" type="checkbox" defaultChecked={prefs?.following}/>Notify me when someone posts an update</label>
 <div className="grid gap-3 sm:grid-cols-2">
 <label>Remind me to post<select name="intervalWeeks" className={field} defaultValue={prefs?.intervalWeeks??0}><option value="0">Never</option><option value="1">Weekly</option><option value="2">Every two weeks</option><option value="4">Every four weeks</option><option value="13">Every thirteen weeks</option></select></label>
 <label>Next reminder ({zone})<input type="date" name="nextAt" min={today} defaultValue={next&&next>=today?next:""} className={field}/></label>
 </div><p className="text-xs text-muted">Daily maintenance skips the reminder if someone already posted during the period. Leave the date blank to start a new period today.</p>
 <button className="rounded-md border border-separator bg-background px-3 py-1.5 hover:bg-default">Save preferences</button>
 </form></details>
}
