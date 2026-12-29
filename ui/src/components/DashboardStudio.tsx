import {useState} from "react";
import {useSearchParams} from "react-router-dom";
import {useQuery,useMutation,useQueryClient} from "@tanstack/react-query";
import {apiFetch,type Team,userMessage} from "../lib/api";
import {locale} from "../lib/localization";
import {Button,LoadError} from "./UI";

type Report={id:string;name:string;dimension:string;measure:string}
type Summary={id:string;name:string}
type Widget={id:string;kind:string;title:string;body:string;result?:{report:Report;groups:Record<string,number>;total:number}}
type Dashboard=Summary&{shared:boolean;own:boolean;cadence?:string;nextAt?:string;widgets:Widget[]}
type Command={path:string;method?:string;body?:unknown;after?:(res:{id:string})=>void}
const field="min-w-0 max-w-full rounded-md border border-separator bg-field-background px-2 py-1 text-foreground";

export function DashboardStudio({team}:{team:Team}){
 const [params,setParams]=useSearchParams();
 const [title,setTitle]=useState("");
 const [report,setReport]=useState("");
 const client=useQueryClient();
 const path="/api/teams/"+team.id;
 const key=["dashboard-studio",team.id];
 const admin=team.role!=="GUEST";
 const list=useQuery({queryKey:[...key,"list"],queryFn:()=>apiFetch<{dashboards:Summary[]}>(path+"/dashboards")});
 const reports=useQuery({queryKey:[...key,"reports"],queryFn:()=>apiFetch<{reports:Report[]}>(path+"/insight-reports")});
 const id=params.get("dashboard")??list.data?.dashboards[0]?.id;
 const endpoint="/dashboards/"+encodeURIComponent(id??"");
 const detail=useQuery({queryKey:[...key,"detail",id],enabled:!!id,queryFn:()=>apiFetch<Dashboard>(path+endpoint)});
 const select=(value:string)=>setParams(prev=>{if(value)prev.set("dashboard",value);else prev.delete("dashboard");return prev});
 const action=useMutation({mutationFn:(cmd:Command)=>apiFetch<{id:string}>(path+cmd.path,{method:cmd.method??"POST",body:JSON.stringify(cmd.body)}),onSuccess:async(r,c)=>{c.after?.(r);await client.invalidateQueries({queryKey:key})}});
 const busy=action.isPending;
 const d=detail.data;
 const current=reports.data?.reports.find(v=>v.id===report);
 return <section aria-label="Dashboards" className="space-y-3 rounded-lg border border-separator bg-background p-4 text-[13px]">
 <header className="flex flex-wrap items-center gap-2"><h2 className="font-semibold">Dashboards</h2>
 <select aria-label="Dashboard" className={field} value={id??""} onChange={e=>select(e.target.value)}>
 {!list.data?.dashboards.length&&<option value="">No dashboards yet</option>}
 {list.data?.dashboards.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select>
 {admin&&<form className="flex flex-wrap items-center gap-2" onSubmit={e=>{e.preventDefault();action.mutate({path:"/dashboards",body:{name:title},after:r=>{setTitle("");select(r.id)}})}}>
 <input className={field} required maxLength={120} placeholder="New dashboard" aria-label="New dashboard name" value={title} onChange={e=>setTitle(e.target.value)}/>
 <Button type="submit" size="xs" disabled={busy}>Create</Button></form>}
 </header>
 {list.isError&&<LoadError query={list}/>}
 {detail.isError&&<><LoadError query={detail}/><Button size="xs" onClick={()=>select("")}>Return to first dashboard</Button></>}
 {action.isError&&<p role="alert" className="text-danger">{userMessage(action.error)}</p>}
 {d&&<>
 <div className="flex flex-wrap items-center gap-3">
 <span className="text-muted">{d.shared?"Shared with team":"Private"}</span>
 {d.own&&<Button size="xs" disabled={busy} onClick={()=>action.mutate({path:endpoint,method:"PATCH",body:{shared:!d.shared}})}>{d.shared?"Make private":"Share with team"}</Button>}
 {admin&&<label>Inbox report <select disabled={busy} value={d.cadence??"off"} className={field} onChange={e=>action.mutate({path:endpoint+"/schedule",method:"PUT",body:{cadence:e.target.value}})}>
 <option value="off">Off</option><option value="daily">Daily</option><option value="weekly">Weekly</option></select></label>}
 {d.nextAt&&<span className="text-muted">Next reminder {new Date(d.nextAt).toLocaleString(locale)}</span>}
 <Button size="xs" variant="ghost" disabled={detail.isFetching} onClick={()=>void detail.refetch()}>Refresh</Button>
 </div>
 <div className="grid gap-3 md:grid-cols-2">
 {d.widgets.map((w,i)=><article key={w.id} className="min-w-0 space-y-2 rounded-lg border border-separator bg-surface p-3">
 <header className="flex flex-wrap items-center gap-2"><h3 className="min-w-0 flex-1 break-words font-semibold">{w.title}</h3>
 {d.own&&i>0&&<Button size="xs" disabled={busy} onClick={()=>{const order=d.widgets.map(v=>v.id);order.splice(i,1);order.splice(i-1,0,w.id);action.mutate({path:endpoint,method:"PATCH",body:{order}})}}>Move up</Button>}
 {d.own&&<Button size="xs" variant="ghost" disabled={busy} onClick={()=>action.mutate({path:endpoint+"/widgets/"+w.id,method:"DELETE"})}>Remove</Button>}
 </header>
 {w.result?<><p className="text-muted">{w.result.report.measure} by {w.result.report.dimension} · {w.result.total.toLocaleString(locale)} total</p>
 <div className="max-h-60 space-y-2 overflow-auto">{Object.entries(w.result.groups).map(([label,n])=><div key={label} className="grid grid-cols-[minmax(5rem,1fr)_2fr_auto] items-center gap-2">
 <span className="truncate" title={label}>{label}</span><div className="h-2 overflow-hidden rounded-md bg-default"><div className="h-full bg-accent" style={{width:100*n/Math.max(1,w.result?.total??1)+"%"}}/></div><span className="tabular-nums">{n.toLocaleString(locale)}</span>
 </div>)}</div></>:<p className="whitespace-pre-wrap break-words">{w.body}</p>}
 </article>)}
 </div>
 {!d.widgets.length&&<p className="text-muted">This dashboard has no widgets.</p>}
 {d.own&&<>
 <div className="flex flex-wrap gap-2">
 <select className={field} aria-label="Saved report" value={report} onChange={e=>setReport(e.target.value)}><option value="">Choose a saved report</option>{reports.data?.reports.map(r=><option value={r.id} key={r.id}>{r.name}</option>)}</select>
 <Button size="xs" disabled={!current||busy} onClick={()=>current&&action.mutate({path:endpoint+"/widgets",body:{kind:"report",insightReportId:current.id,title:current.name}})}>Add widget</Button></div>
 {reports.isError&&<LoadError query={reports}/>}
 <details><summary className="cursor-pointer font-medium">Create a shared report</summary>
 <form className="mt-3 flex flex-wrap items-center gap-2" onSubmit={e=>{e.preventDefault();const form=e.currentTarget;const values=new FormData(form);action.mutate({path:"/insight-reports",body:{name:values.get("name"),measure:values.get("measure"),dimension:values.get("dimension"),filter:JSON.stringify(Object.fromEntries(["search","priority","status"].filter(k=>values.get(k)).map(k=>[k,values.get(k)])))},after:r=>{setReport(r.id);form.reset()}})}}>
 <input className={field} required name="name" aria-label="Report name" placeholder="Report name" maxLength={120}/>
 <select name="measure" aria-label="Measure" className={field}>{["count","points","completed","open"].map(v=><option key={v}>{v}</option>)}</select>
 <label>by <select name="dimension" className={field}>{["status","priority","month","assignee","cycle","project","creator"].map(v=><option key={v}>{v}</option>)}</select></label>
 <input className={field} name="search" placeholder="Issue search" aria-label="Issue search"/>
 <select name="priority" className={field} aria-label="Priority"><option value="">All priorities</option>{["URGENT","HIGH","MEDIUM","LOW","NONE"].map(v=><option key={v}>{v}</option>)}</select>
 <select name="status" className={field} aria-label="Status"><option value="">All statuses</option>{["BACKLOG","TODO","IN_PROGRESS","DONE","CANCELLED"].map(v=><option key={v}>{v}</option>)}</select>
 <Button size="xs" type="submit" disabled={busy}>Save report</Button>
 </form></details></>}
 </>}
 </section>
}
