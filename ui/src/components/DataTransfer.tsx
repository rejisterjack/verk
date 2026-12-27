import {locale as regionalLocale} from "../lib/localization";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "../lib/api";
import { useReportError, useToast } from "./Toast";
import { Button, LoadError } from "./UI";

const card = "space-y-3 rounded-lg border border-separator bg-background p-5 text-[12px]";
const field =
  "mt-1 block w-full min-w-0 rounded-md border border-separator bg-field-background px-2 py-1.5 text-foreground focus:border-accent";
const heading = "text-[16px] font-semibold text-foreground";
const link =
  "inline-flex min-h-8 items-center rounded-md border border-separator bg-surface px-3 font-medium hover:bg-default";
type Plan = {
  ready: boolean;
  totalRows: number;
  validRows: number;
  errors: { row: number; field: string; message: string }[];
};
type Run = {
  id: string;
  source: string;
  status: string;
  stage: string;
  counts?: { created: number; skipped: number;updated?:number;images?:number;archived?:number;unresolved?:number };
  error?: string;
  cursor?: { sourceTeamId?: string };
};
type Archive = {
  id: string;
  status: string;
  createdAt: string;
  expiresAt: string;
  size: number;
  sha256: string;
};
const columns = {
  title: "Title",
  description: "Description",
  status: "Status",
  priority: "Priority",
  sourceId: "Source ID",
};
const active = (item: { status: string }) => ["queued", "running"].includes(item.status);
const actions: Record<string, string[]> = {
  running: ["pause", "cancel"],
  queued: ["pause", "cancel"],
  paused: ["resume", "cancel"],
  failed: ["retry", "cancel"],
};

export function DataTransfer({ teamId }: { teamId: string }) {
  const root = `/api/teams/${teamId}`;
  const reportError = useReportError();
  const { toast } = useToast();
  const client = useQueryClient();
  const [csv, setCsv] = useState("");
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [manual, setManual] = useState(false);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [result, setResult] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [sources,setSources]=useState<Array<{id:string;key:string;name:string;archived:boolean}>>([]);
  const [discovering,setDiscovering]=useState(false);
  const [source,setSource]=useState("");
  const [lookupError,setLookupError]=useState("");
  async function discover(form:HTMLFormElement|null){
    if(!form)return;
    const apiKey=new FormData(form).get("apiKey");
    if(!apiKey){setLookupError("Enter a personal API key to list teams.");return;}
    setDiscovering(true);setLookupError("");setSources([]);setSource("");
    try{
     const data=await apiFetch<{teams:typeof sources}>(root+"/import/discover",{method:"POST",body:JSON.stringify({apiKey})});
     setSources(data.teams);if(!data.teams.length)setLookupError("No readable teams were returned.");
    }catch{setLookupError("Could not list teams. Check the key and its read access.")}
    finally{setDiscovering(false)}
  }
  const runs = useQuery({
    queryKey: ["imports", teamId],
    queryFn: () => apiFetch<{ runs: Run[] }>(root + "/import/runs"),
    refetchInterval: (query) =>
      query.state.data?.runs.some((run) => run.source === "linear" && active(run)) ? 2500 : false,
  });
  const exports = useQuery({
    queryKey: ["exports", teamId],
    queryFn: () => apiFetch<{ exports: Archive[] }>(root + "/export/linear"),
    refetchInterval: (query) => (query.state.data?.exports.some(active) ? 4000 : false),
  });
  const linear =
    runs.data?.runs.filter((run) => run.source === "linear" && run.stage !== "source_required") ?? [];
  function reset() {
    setPlan(null);
    setResult("");
  }
  const upload = useMutation({
    mutationFn: async (preview: boolean) => {
      const body = JSON.stringify({
        csv,
        mapping: manual
          ? Object.fromEntries(Object.entries(mapping).filter(([, name]) => name.trim()))
          : undefined,
      });
      return apiFetch<Plan | { created: number; skipped: number }>(
        root + "/import/csv" + (preview ? "/preview" : ""),
        { method: "POST", body },
      );
    },
    onError: reportError,
    onSuccess: (res) => {
      if ("ready" in res) {
        setPlan(res);
        return;
      }
      reset();
      setResult(`Imported ${res.created} issues. Skipped ${res.skipped} existing issues.`);
      void client.invalidateQueries({ queryKey: ["issues", teamId] });
      void runs.refetch();
    },
  });
  const control = useMutation({
    mutationFn: ({ id, action }: { id: string; action: string }) =>
      apiFetch(root + "/import/runs/" + id + "/control", {
        method: "POST",
        body: JSON.stringify({ action }),
      }),
    onSettled: () => runs.refetch(),
    onError: reportError,
  });
  const createZip = useMutation({
    mutationFn: () => apiFetch(root + "/export/linear", { method: "POST" }),
    onSuccess: () => exports.refetch(),
    onError: reportError,
  });
  return (
    <div className="space-y-4">
      <section className={card}>
        <h2 className={heading}>Import CSV</h2>
        <p className="text-muted">
          Preview up to 5,000 rows or 5 MB. An ID column lets Verk skip issues already imported from this
          source.
        </p>
        <label className="block">
          CSV data
          <textarea
            className={field + " h-32 font-mono"}
            placeholder="Title,Status,Priority"
            value={csv}
            disabled={upload.isPending}
            onChange={(e) => {
              reset();
              setCsv(e.target.value);
            }}
          />
        </label>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            disabled={upload.isPending}
            checked={manual}
            onChange={(e) => {
              reset();
              setManual(e.target.checked);
            }}
          />
          Use custom column names
        </label>
        {manual && (
          <div className="grid gap-2 sm:grid-cols-2">
            {Object.entries(columns).map(([key, label]) => (
              <label key={key}>
                {label} column
                <input
                  className={field}
                  disabled={upload.isPending}
                  placeholder={key === "title" ? "Required" : "Optional"}
                  value={mapping[key] ?? ""}
                  onChange={(e) => {
                    reset();
                    setMapping({ ...mapping, [key]: e.target.value });
                  }}
                />
              </label>
            ))}
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            disabled={!csv.trim() || upload.isPending || (manual && !mapping.title?.trim())}
            onClick={() => upload.mutate(true)}
          >
            Preview CSV
          </Button>
          <Button
            variant="primary"
            disabled={!plan?.ready || !plan.validRows || upload.isPending}
            onClick={() => upload.mutate(false)}
          >
            Import issues
          </Button>
        </div>
        <div role="status">
          {result}
          {plan && (
            <>
              <p>
                {plan.validRows} of {plan.totalRows} rows valid
              </p>
              {plan.errors.length > 0 && (
                <ul className="verk-scroll-thin max-h-44 overflow-auto break-words text-danger">
                  {plan.errors.map((err, index) => (
                    <li key={index}>
                      Row {err.row} · {err.field} · {err.message}
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </div>
      </section>
      <section className={card}>
        <h2 className={heading}>Import from Linear</h2>
        <p className="text-muted">
          Copy active and archived issues, workflow states, source attribution and parent links. Newer source edits update unchanged local issues. Trashed source issues become local archives. Local edits are reported for review.
        </p>
        <form
          className="space-y-3"
          autoComplete="off"
          onSubmit={async (e) => {
            e.preventDefault();
            const form = e.currentTarget;
            const values = new FormData(form);
            setSubmitting(true);
            form.reset();setSource("");setSources([]);
            try {
              await apiFetch(root + "/import/runs", {
                method: "POST",
                body: JSON.stringify({
                  source: "linear",
                  sourceTeamId: values.get("sourceTeamId"),
                  apiKey: values.get("apiKey"),
                }),
              });
              toast({ title: "Linear import queued", tone: "success" });
              await runs.refetch();
            } catch (err) {
              reportError(err);
            } finally {
              setSubmitting(false);
            }
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <label>
              Source team
              {sources.length?<select className={field} required name="sourceTeamId" value={source} onChange={e=>setSource(e.target.value)} disabled={submitting}><option value="">Choose an accessible team</option>{sources.map(t=><option value={t.id} key={t.id}>{t.key} · {t.name}{t.archived?" (archived)":""}</option>)}</select>:<input className={field} required name="sourceTeamId" placeholder="Team ID or list teams" disabled={submitting||discovering} value={source} onChange={e=>setSource(e.target.value)}/>}
            </label>
            <label>
              Personal API key
              <input
                className={field}
                required
                name="apiKey"
                onChange={()=>{setSources([]);setLookupError("")}}
                type="password"
                autoComplete="off"
                disabled={submitting||discovering}
              />
            </label>
          </div>
          <p className="text-muted">
            Verk stores the key encrypted until completion or cancellation. Cancelling keeps issues already
            imported.
          </p>
          {lookupError&&<p role="alert" className="text-danger">{lookupError}</p>}
          <Button type="button" loading={discovering} disabled={submitting} onClick={e=>void discover(e.currentTarget.form)}>List teams</Button>
          <Button type="submit" disabled={discovering} loading={submitting}>
            Start Linear import
          </Button>
        </form>
        {runs.isError && <LoadError query={runs} />}
        {linear.map((run) => (
          <div key={run.id} className="space-y-1 border-t border-separator pt-3">
            <p className="break-words font-medium">
              {run.cursor?.sourceTeamId} · {run.status}
            </p>
            <p className="text-muted">
              {run.counts?.created ?? 0} imported · {run.counts?.updated??0} updated · {run.counts?.skipped ?? 0} skipped · {run.counts?.archived??0} archived · {run.counts?.images??0} images · {run.counts?.unresolved??0} unresolved
            </p>
            <ImportReport root={root} run={run}/>
            {run.error && <p className="text-danger">{run.error}</p>}
            <div className="flex gap-2">
              {actions[run.status]?.map((action) => (
                <Button
                  size="sm"
                  key={action}
                  disabled={control.isPending}
                  onClick={() => {
                    if (
                      action !== "cancel" ||
                      window.confirm(
                        "Cancel this import and remove the stored key? Already imported issues will be kept.",
                      )
                    )
                      control.mutate({ id: run.id, action });
                  }}
                >
                  {action[0].toUpperCase() + action.slice(1)}
                </Button>
              ))}
            </div>
          </div>
        ))}
      </section>
      <section className={card}>
        <h2 className={heading}>Export team data</h2>
        <p className="text-muted">
          ZIP files include active issues, projects, cycles, labels, comments, documents, local attachments
          and a checksum manifest. External attachments are skipped. Archives up to 25 MB are available for
          24 hours.
        </p>
        <div className="flex flex-wrap gap-2">
          <a className={link} href={root + "/export"}>
            Export issues as CSV
          </a>
          <Button
            loading={createZip.isPending}
            disabled={exports.data?.exports.some(active)}
            onClick={() => createZip.mutate()}
          >
            Prepare ZIP
          </Button>
        </div>
        {exports.isError && <LoadError query={exports} />}
        {exports.data?.exports.map((item) => (
          <div key={item.id} className="space-y-1 border-t border-separator pt-3">
            <p>
              {new Date(item.createdAt).toLocaleString(regionalLocale)} · {item.status}
            </p>
            {item.status === "completed" && (
              <>
                <a className={link} href={root + "/export/linear/" + item.id}>
                  Download ZIP
                </a>
                <p className="text-muted">
                  {item.size.toLocaleString(regionalLocale)} bytes · Expires {new Date(item.expiresAt).toLocaleString(regionalLocale)}
                </p>
                <p className="break-all font-mono text-[11px] text-muted">SHA-256 {item.sha256}</p>
              </>
            )}
            {item.status === "failed" && (
              <p className="text-danger">
                Check the archive size and local attachment files, then try again.
              </p>
            )}
          </div>
        ))}
      </section>
      <ArchiveRestore key={teamId} root={root} />
    </div>
  );
}

type RestoreReport = {
  applied: boolean;
  replayed?: boolean;
  sha256: string;
  projects: number;
  cycles: number;
  issues: number;
  labels: number;
  comments: number;
  relations: number;
  documents: number;
  attachments: number;
  externalAttachmentsSkipped: number;
  unresolvedReferences: number;
};
function ArchiveRestore({ root }: { root: string }) {
  const [file, select] = useState<File | null>(null);
  const [report, setReport] = useState<RestoreReport | null>(null);
  const [error, setError] = useState("");
  const client = useQueryClient();
  const restore = useMutation({
    mutationFn: (confirm: boolean) =>
      apiFetch<RestoreReport>(root + "/import/archive", {
        method: "POST",
        body: file,
        headers: {
          "Content-Type": "application/zip",
          ...(confirm && report ? { "X-Verk-Restore-Sha256": report.sha256 } : {}),
        },
      }),
    onMutate: () => setError(""),
    onSuccess: (result) => {
      setReport(result);
      if (result.applied) void client.invalidateQueries();
    },
    onError: () =>
      setError(
        "Restore unavailable. Check that you own an empty team and selected an intact version 2 Verk ZIP within your workspace limits.",
      ),
  });
  return (
    <section className={card}>
      <h2 className={heading}>Restore a team archive</h2>
      <p className="text-muted">
        Select a version 2 ZIP up to 25 MB. A team owner can restore into an empty team. Documents go into a
        restricted space. Cycles start inactive. Account permissions, assignments and external files are
        excluded.
      </p>
      <input
        className={field}
        aria-label="Team archive"
        type="file"
        accept=".zip,application/zip"
        disabled={restore.isPending}
        onChange={(e) => {
          setReport(null);
          const chosen = e.target.files?.[0] ?? null;
          setError(chosen && chosen.size > 25 * 1024 * 1024 ? "Select a ZIP up to 25 MB." : "");
          select(chosen);
        }}
      />
      {file && !report && (
        <Button
          disabled={file.size > 25 * 1024 * 1024}
          loading={restore.isPending}
          onClick={() => restore.mutate(false)}
        >
          Preview restore
        </Button>
      )}
      {error && (
        <p className="text-danger" role="alert">
          {error}
        </p>
      )}
      {report && (
        <>
          <h3 className="font-medium" role="status">
            {report.replayed ? "Already restored" : report.applied ? "Restored" : "Preview only"}
          </h3>
          <p>
            {report.issues} issues · {report.comments} comments · {report.relations} relations ·{" "}
            {report.labels} labels · {report.projects} projects · {report.cycles} cycles ·{" "}
            {report.documents} documents · {report.attachments} attachments
          </p>
          {(report.unresolvedReferences > 0 || report.externalAttachmentsSkipped > 0) && (
            <p className="text-warning">
              {report.unresolvedReferences} references could not be linked.{" "}
              {report.externalAttachmentsSkipped} external attachments were skipped.
            </p>
          )}
          <p className="break-all font-mono text-muted">SHA-256 {report.sha256}</p>
          {!report.applied && (
            <Button variant="primary" loading={restore.isPending} onClick={() => restore.mutate(true)}>
              Restore into this team
            </Button>
          )}
        </>
      )}
    </section>
  );
}

function ImportReport({root,run}:{root:string;run:Run}){
 const [open,setOpen]=useState(false);
 const q=useQuery({queryKey:["import-report",root,run.id,run.status,run.counts?.created],enabled:open,refetchInterval:open&&active(run)?5000:false,
 queryFn:()=>apiFetch<{manifest:{resources?:string[]};notices:{id:string;reason:string}[];checkpoints:{at:string;total:number;created:number}[]}>(root+"/import/runs/"+encodeURIComponent(run.id)+"/report")});
 return <details onToggle={e=>setOpen(e.currentTarget.open)}><summary className="cursor-pointer text-accent">Scope and reconciliation</summary>
 {q.isError&&<LoadError query={q}/>}
 {q.data&&<div className="max-h-52 space-y-1 overflow-auto text-xs">
 <p>Run {run.id} · {q.data.manifest.resources?.join(", ")}</p>
 {q.data.notices.map(n=><p className="break-all text-warning" key={n.id+n.reason}>{n.id} · {n.reason}</p>)}
 {q.data.notices.length===500&&<p>Showing the first 500 notices.</p>}
 {q.data.checkpoints.map((c,i)=><p key={i}>{new Date(c.at).toLocaleString()} · {c.total} read · {c.created} created</p>)}
 </div>}
 </details>
}
