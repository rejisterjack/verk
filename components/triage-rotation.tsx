import { revalidatePath } from "next/cache";
import { notFound } from "next/navigation";
import { requireTeamBySlug } from "@/lib/rbac";
import { rotationSchema } from "@/lib/triage-clock";
import { planningDay } from "@/lib/services/planning-subscriptions";
import { saveRotation, dutyOwner } from "@/lib/services/triage-queue";

export async function TriageRotation({teamSlug,people}:{teamSlug:string;people:{id:string;label:string}[]}) {
  const {team,membership} = await requireTeamBySlug(teamSlug);
  const current = await dutyOwner(team);
  const parsed = rotationSchema.safeParse(team.triageRotation);
  const rotation = parsed.success ? parsed.data : null;
  const today = planningDay(new Date(),team.timezone);
  const admin = membership.role==="OWNER" || membership.role==="ADMIN";
  const teamId = team.id;
  async function save(data:FormData) {
    "use server";
    const actor=await requireTeamBySlug(teamSlug,"ADMIN");
    if (actor.team.id!==teamId) notFound();
    const slots = data.getAll("owner").map(String).filter(Boolean);
    const overrideId = String(data.get("override") ?? "") || null;
    await saveRotation(teamId,actor.user.id,actor.membership.role,{
      start:data.get("start"),days:Number(data.get("days")),people:slots,
      overrideId,until:overrideId?String(data.get("until") ?? ""):null,
    });
    revalidatePath("/t/"+teamSlug+"/triage");
  }
  const options = people.map(p=><option key={p.id} value={p.id}>{p.label}</option>);
  const field = "mt-1 w-full rounded-md border border-separator bg-background px-2 py-1.5";
  return <section className="space-y-2 rounded-lg border border-separator bg-surface p-3 text-xs">
    <h2 className="text-[13px] font-medium">Triage responsibility</h2>
    <p>On duty today &middot; {people.find(p=>p.id===current)?.label ?? "Unassigned"}</p>
    {admin && <details>
      <summary className="cursor-pointer text-accent">Manage rotation</summary>
      <form action={save} className="mt-3 space-y-3">
        <p className="text-muted">Owners rotate in order at midnight in {team.timezone}. Clear all slots to use the team owner setting.</p>
        <div className="grid grid-cols-2 gap-2">
          <label>Starts<input required className={field} name="start" type="date" defaultValue={rotation?.start ?? today}/></label>
          <label>Days per shift<input required className={field} name="days" type="number" min={1} max={90} defaultValue={rotation?.days ?? 7}/></label>
        </div>
        <div className="grid max-h-48 gap-1 overflow-y-auto">
          {Array.from({length:Math.min(100,Math.max(people.length,rotation?.people.length ?? 0))},(_,i)=>
            <select className={field} key={i} name="owner" aria-label={"Rotation slot "+(i+1)} defaultValue={rotation?.people[i] ?? ""}>
              <option value="">Slot {i+1}</option>{options}
            </select>)}
        </div>
        <label className="block">Temporary owner<select className={field} name="override" defaultValue={rotation?.overrideId ?? ""}>
          <option value="">No override</option>{options}
        </select></label>
        <label className="block">Through date<input className={field} name="until" type="date" defaultValue={rotation?.until ?? ""}/></label>
        <button className="rounded-md bg-accent px-3 py-1.5 text-accent-foreground">Save rotation</button>
      </form>
    </details>}
  </section>;
}
