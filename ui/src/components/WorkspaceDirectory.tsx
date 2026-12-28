import {locale as regionalLocale} from "../lib/localization";
import { useMutation,useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, Navigate, useLocation, useParams } from "react-router-dom";
import { apiFetch, userMessage, VerkApiError } from "../lib/api";
import { Button, CopyButton, LoadError } from "./UI";
import { WorkspaceUsage } from "./WorkspaceUsage";

type Member = { id: string; revision: number; role: string; userId: string; email: string | null; name: string | null };
type Invite = { id: string; email: string; role: string; expiresAt: string; acceptedAt: string | null };
type Workspace = { name: string; role: string; teams: Array<{ id: string; name: string; slug: string; isPrivate: boolean; role: string | null }> };
const control = "h-8 rounded-md border border-separator bg-field-background px-2 text-[13px]";
const row = "flex flex-wrap items-center gap-2 border-t border-separator py-3";
const panel = "space-y-3 rounded-lg border border-separator bg-background p-5 text-[13px]";
const roles = ["MEMBER", "GUEST", "ADMIN"];
const canManage = (role: string | null) => role === "ADMIN" || role === "OWNER";

export function DirectoryPage() {
  const { workspaceId = "" } = useParams();
  const location = useLocation();
  const me = useQuery({ queryKey: ["directory-user"], retry: false,
    queryFn: () => apiFetch<{ user: { id: string } }>("/api/auth/me") });
  if (me.error instanceof VerkApiError && me.error.status === 401) {
    return <Navigate replace to="/login" state={{ returnTo: location.pathname }} />;
  }
  if (me.isError) return <LoadError query={me} />;
  return <main className="verk-scroll-thin flex-1 overflow-auto bg-surface px-4 py-8">
    <div className="mx-auto max-w-3xl space-y-5">
      <Link className="text-[13px] text-accent" to="/t">Back to Verk</Link>
      {me.data && <WorkspaceDirectory key={workspaceId} workspaceId={workspaceId} userId={me.data.user.id} />}
    </div>
  </main>;
}

export function WorkspaceDirectory({ workspaceId, userId }: { workspaceId: string; userId: string }) {
  const qc = useQueryClient();
  const base = "/api/workspaces/" + encodeURIComponent(workspaceId);
  const queryKey = ["directory", workspaceId, userId];
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("MEMBER");
  const [invite, setInvite] = useState<{ url: string; id: string }>();
  const [filter, setFilter] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const directory = useQuery({
    queryKey,
    queryFn: async () => {
      const { workspace } = await apiFetch<{ workspace: Workspace }>(base);
      const { members } = await apiFetch<{ members: Member[] }>(base + "/members");
      const { invites } = canManage(workspace.role)
        ? await apiFetch<{ invites: Invite[] }>(base + "/invites") : { invites: [] };
      return { workspace, members, invites };
    },
    retry: false,
  });

  async function change(path: string, method: string, body?: object, revision?: number) {
    setBusy(true);
    setError("");
    setInvite(undefined);
    try {
      const result = await apiFetch<{ id: string; token?: string }>(path, {
        method, body: JSON.stringify(body), ifMatchRevision: revision,
      });
      if (result.token) {
        setInvite({ url: location.origin + "/invite/workspace/" + encodeURIComponent(result.token), id: result.id });
        setEmail("");
      }
      await qc.invalidateQueries({ queryKey: ["me"] });
      await qc.invalidateQueries({ queryKey: ["workspace-usage", workspaceId] });
    } catch (e) {
      setError(e instanceof VerkApiError && e.status === 409
        ? "The change could not be applied. Review the refreshed roles and check for pending invitations or sole ownership."
        : userMessage(e, "Could not update this workspace."));
    } finally {
      await directory.refetch();
      setBusy(false);
    }
  }

  if (directory.isError) return <LoadError query={directory} />;
  if (!directory.data) return <p role="status">Loading workspace…</p>;
  const { workspace, members, invites } = directory.data;
  const admin = canManage(workspace.role);
  const owner = workspace.role === "OWNER";
  const visible = members.filter(m => [m.name, m.email, m.role].some(v => v?.toLowerCase().includes(filter.trim().toLowerCase())));

  return <div className="space-y-4" aria-busy={busy}>
    {error && <p className="text-[13px] text-danger" role="alert">{error}</p>}
    <section className={panel}>
      <h2 className="text-[15px] font-semibold">{workspace.name} directory</h2>
      <p className="text-muted">Your workspace role is {workspace.role.toLowerCase()}. Team roles are managed separately.</p>
      <input aria-label="Filter workspace members" placeholder="Search members" className={control + " w-full"}
        value={filter} onChange={event => setFilter(event.target.value)} />
      {!visible.length && <p>No members match this search.</p>}
      {visible.map(member => {
        const title = member.email || member.name || "Member";
        const path = base + "/members/" + encodeURIComponent(member.id);
        const editable = admin && member.userId !== userId && member.role !== "OWNER";
        return <div className={row} key={member.id}>
          <div className="min-w-0 flex-1 break-words">
            <p className="font-medium">{member.name || member.email || "Member"}{member.userId === userId ? " (you)" : ""}</p>
            {member.name && member.email && <p className="text-muted">{member.email}</p>}
          </div>
          {editable ? <>
            <select className={control} disabled={busy} aria-label={"Role for " + title} value={member.role}
              onChange={event => {
                const next = event.target.value;
                if (window.confirm("Change " + title + " to " + next.toLowerCase() + "? Reducing access also revokes delegated credentials."))
                  void change(path, "PATCH", { role: next }, member.revision);
              }}>
              {roles.map(v => <option key={v}>{v}</option>)}
            </select>
            {owner && <Button size="xs" disabled={busy} onClick={() => {
              if (window.confirm("Transfer workspace ownership to " + title + "? You will become an admin. Your workspace credentials and outstanding invitations will be revoked."))
                void change(path, "PATCH", { role: "OWNER", transferOwnership: true }, member.revision);
            }}>Transfer ownership</Button>}
            <Button size="xs" disabled={busy} onClick={() => {
              if (window.confirm("Remove " + title + " from this workspace and its teams?"))
                void change(path, "DELETE", undefined, member.revision);
            }}>Remove</Button>
          </> : <span className="text-muted">{member.role}</span>}
        </div>;
      })}
    </section>
    {admin && <WorkspaceUsage key={workspaceId} workspaceId={workspaceId} userId={userId} />}
    {admin && <section className={panel}>
      <h2 className="text-[14px] font-semibold">Workspace invitations</h2>
      <form className="flex flex-wrap gap-2" onSubmit={event => {
        event.preventDefault();
        void change(base + "/invites", "POST", { email: email.trim(), role });
      }}>
        <input type="email" aria-label="Workspace invite email" placeholder="Email address" required value={email}
          onChange={event => setEmail(event.target.value)} className={control + " min-w-0 flex-1"} />
        <select aria-label="Invitation role" value={role} className={control} onChange={event => setRole(event.target.value)}>
          {roles.map(v => <option key={v}>{v}</option>)}
        </select>
        <Button disabled={busy} type="submit" variant="primary">Create invitation</Button>
      </form>
      {invite && invites.some(i => i.id === invite.id && !i.acceptedAt) && <div className="space-y-2">
        <p role="status">Share this link privately with the invited person. It is shown only once.</p>
        <div className="flex gap-2"><input readOnly className={control + " min-w-0 flex-1"} aria-label="Private invitation link" value={invite.url} />
          <CopyButton value={invite.url} label="Copy link" /></div>
      </div>}
      {invites.filter(i => !i.acceptedAt).map(i => {
        const path = base + "/invites/" + encodeURIComponent(i.id);
        return <div key={i.id} className={row}>
          <div className="min-w-0 flex-1 break-words"><p>{i.email}</p>
            <p className="text-muted">{i.role} · Expires {new Date(i.expiresAt).toLocaleDateString(regionalLocale)}</p></div>
          {(owner || i.role !== "OWNER") && <>
            <Button disabled={busy} size="xs" onClick={() => void change(path + "/resend", "POST")}>Replace link</Button>
            <Button disabled={busy} size="xs" onClick={() => void change(path, "DELETE")}>Revoke</Button>
          </>}
        </div>;
      })}
    </section>}
    <section className={panel}>
      <h2 className="text-[14px] font-semibold">Teams</h2>
      {!workspace.teams.length && <p className="text-muted">Ask a team administrator for a team invitation.</p>}
      {workspace.teams.map(t => <div className={row} key={t.id}>
        <div className="flex-1">{t.role ? <Link className="text-accent" to={"/t/" + t.slug + "/issues"}>{t.name}</Link> : t.name}</div>
        <span className="text-muted">{t.isPrivate ? "Private" : "Visible to workspace"}</span>
        {canManage(t.role) && <Button disabled={busy} size="xs" onClick={() => {
          if (window.confirm("Change visibility for " + t.name + "?"))
            void change("/api/teams/" + encodeURIComponent(t.id), "PATCH", { isPrivate: !t.isPrivate });
        }}>{t.isPrivate ? "Show in workspace" : "Make private"}</Button>}
        {t.role&&t.role!=="GUEST"&&<TeamAccess team={t} teams={workspace.teams}/>}
      </div>)}
    </section>
  </div>;
}

type TeamRow=Workspace["teams"][number];
type Access={canInvite:boolean;revision:number;parentId?:string|null;allowedDomains:string[];members:Array<{id:string;name:string}>;delegates:string[]}
function TeamAccess({team,teams}:{team:TeamRow;teams:TeamRow[]}){
 const [open,setOpen]=useState(false);
 const [link,setLink]=useState("");
 const root="/api/teams/"+encodeURIComponent(team.id);
 const query=useQuery({queryKey:["team-access",team.id],enabled:open,queryFn:()=>apiFetch<Access>(root+"/access-policy")});
 const save=useMutation({mutationFn:(body:unknown)=>apiFetch(root+"/access-policy",{method:"PUT",body:JSON.stringify(body)}),onSuccess:()=>{setLink("");void query.refetch()}});
 const invite=useMutation({mutationFn:(data:FormData)=>apiFetch<{token:string}>(root+"/invites",{method:"POST",body:JSON.stringify(Object.fromEntries(data))}),onMutate:()=>setLink(""),onSuccess:r=>setLink(location.origin+"/invite/"+encodeURIComponent(r.token))});
 const p=query.data;
 return <details className="w-full" onToggle={e=>{setOpen(e.currentTarget.open);setLink("")}}>
 <summary className="cursor-pointer text-muted">Team access</summary>
 {query.isError&&<LoadError query={query}/>}
 {p&&canManage(team.role)&&<form key={p.revision} className="mt-3 space-y-3" onSubmit={e=>{
 e.preventDefault();const data=new FormData(e.currentTarget);
 save.mutate({revision:p.revision,parentId:data.get("parent")||null,allowedDomains:String(data.get("domains")).split(/[,\s]+/).filter(Boolean),delegates:data.getAll("delegate")})
 }}>
 <fieldset disabled={team.role!=="OWNER"||save.isPending} className="space-y-2">
 <label className="block">Parent team <select name="parent" defaultValue={p.parentId??""} className={control}>
 <option value="">No parent</option>{teams.filter(t=>t.id!==team.id&&(canManage(t.role)||t.id===p.parentId)).map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
 <label className="block">Allowed email domains<input className={control+" mt-1 w-full"} name="domains" placeholder="example.org, company.com" defaultValue={p.allowedDomains.join(", ")}/></label>
 <p className="text-muted">New members must match every applicable parent and team domain list. An empty list adds no restriction. Existing members keep access.</p>
 <p className="font-medium">Delegate member and guest invitations</p>
 {p.members.map(m=><label className="flex items-center gap-2" key={m.id}><input type="checkbox" name="delegate" value={m.id} defaultChecked={p.delegates.includes(m.id)}/>{m.name}</label>)}
 {!p.members.length&&<p className="text-muted">No eligible members.</p>}
 {team.role==="OWNER"&&<><p className="text-muted">Removing a delegate revokes their outstanding invitations.</p><Button type="submit" size="xs" loading={save.isPending}>Save access policy</Button></>}
 </fieldset>
 {save.isError&&<p role="alert" className="text-danger">{userMessage(save.error)}</p>}
 {save.isSuccess&&<p role="status" className="text-success">Policy saved</p>}
 </form>}
 {p?.canInvite?<form className="mt-3 flex flex-wrap gap-2" onSubmit={e=>{e.preventDefault();invite.mutate(new FormData(e.currentTarget))}}>
 <input required name="email" type="email" aria-label="Team invitation email" placeholder="Email address" className={control}/>
 <select className={control} name="role" aria-label="Team invitation role"><option>MEMBER</option><option>GUEST</option></select>
 <Button type="submit" size="xs" loading={invite.isPending}>Create team invitation</Button>
 {link&&<div className="flex w-full gap-2"><input readOnly type="password" value={link} className={control+" min-w-0 flex-1"} aria-label="Team invitation link"/><CopyButton label="Copy private link" value={link}/></div>}
 {invite.isError&&<p className="text-danger" role="alert">{userMessage(invite.error)}</p>}
 </form>:p&&<p className="mt-2 text-muted">A team owner can grant invitation access.</p>}
 </details>
}
