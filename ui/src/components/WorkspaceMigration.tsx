import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "./UI";
import { disconnect, driveDisclosure, openGoogle, setup } from "./CloudGate";

const modes = {
  database: "PostgreSQL only",
  files: "S3 storage only",
  both: "PostgreSQL and S3",
  restore: "Restore a backup into new PostgreSQL and S3 storage",
};
const labels = {
  checking: "Checking the destination and workspace owner…",
  backup: "Creating and verifying your encrypted backup…",
  files: "Copying and checking files…",
  database: "Importing and verifying database tables…",
  review: "Verified and ready to switch",
  switching: "Switching the workspace…",
  complete: "Transfer complete",
  failed: "Transfer stopped",
};
type Mode = keyof typeof modes;
type Progress = {
  id: string;
  phase: keyof typeof labels;
  done: number;
  total: number;
  message?: string;
  backup?: string;
  review?: { database?: string; bucket?: string; files: number; rows: number; snapshotAt: number; restore: boolean; remember: boolean };
  remembered?: boolean | null;
};
type Response = { transfer?: Progress; archives?: string[] };
type Stats = { bucket: string; bytes: number; databaseBytes?: number; pending?: number };
const field = "mt-1 block w-full min-w-0 rounded-md border border-separator bg-field-background px-3 py-2 text-foreground focus:border-accent";

// Native backups use a creation time in milliseconds. Preserve custom names
// and always submit the original filename, even when two dates look alike.
function backupOption(name: string) {
  const match = /^verk-(desktop|pre-migration|pre-upgrade|transfer)-([0-9]{13})(?:-[^.]+)?\.verkbackup$/.exec(name);
  if (!match) return { name, created: 0, label: name };
  const created = Number(match[2]);
  const kind = match[1] === "desktop" ? "Manual" : match[1] === "transfer" ? "Transfer" :
    match[1] === "pre-upgrade" ? "Before upgrade" : "Before migration";
  return { name, created, label: new Date(created).toLocaleString() + " · " + kind + " · " + name };
}

export function WorkspaceMigration({ data, backupRevision, backingUp }: {
  data?: Stats;
  backupRevision: number;
  backingUp: boolean;
}) {
  const [mode, setMode] = useState<Mode>("database");
  const [opened, setOpened] = useState(false);
  const [job, setJob] = useState<Progress>();
  const [waiting, setWaiting] = useState(false);
  const [attention, setAttention] = useState("");
  const [archives, setArchives] = useState<ReturnType<typeof backupOption>[]>([]);
  const [selectedArchive, setSelectedArchive] = useState("");
  const [refreshId, setRefreshId] = useState(0);
  const [archiveState, setArchiveState] = useState<"loading" | "ready" | "error">("loading");
  const request = useRef<AbortController | null>(null);
  const attempt = useRef("");
  const moving = !!job && !["complete", "failed"].includes(job.phase);
  const database = mode !== "files";
  const storage = mode !== "database";

  const restoring = opened && mode === "restore" && !moving && !waiting;
  // Reattach after navigating away. Only public progress metadata is polled.
  useEffect(() => {
    let stopped = false;
    let timer: number;
    async function refresh() {
      try {
        const response = await setup<Response>("transfer");
        if (stopped) return;
        setAttention(previous => previous === "Progress unavailable. Reconnecting…" ? "" : previous);
        const names = response.archives ?? [];
        setArchives(names.map(backupOption).sort((a, b) => b.created - a.created));
        setSelectedArchive(previous => names.includes(previous) ? previous : "");
        setArchiveState("ready");
        if (response.transfer) {
          const current = response.transfer;
          setJob(current);
          if (!["complete", "failed"].includes(current.phase)) {
            timer = window.setTimeout(() => void refresh(), 1200);
          }
        }
      } catch {
        if (!stopped && restoring) setArchiveState("error");
        if (!stopped && moving) {
          setAttention("Progress unavailable. Reconnecting…");
          timer = window.setTimeout(() => void refresh(), 3000);
        }
      }
    }
    if (restoring) setArchiveState("loading");
    if (!waiting) void refresh();
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [moving, waiting, opened, restoring, backupRevision, refreshId]);

  useEffect(() => () => request.current?.abort(), []);

  async function begin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (backingUp || (mode === "restore" && (archiveState !== "ready" || !selectedArchive))) return;
    const values = new FormData(event.currentTarget);
    const value = (name: string) => String(values.get(name) ?? "");
    const plan = {
      databaseUrl: database ? value("database").trim() : undefined,
      archive: mode === "restore" ? value("archive") : undefined,
      storage: storage ? {
        endpoint: value("endpoint").trim(), region: value("region").trim(),
        bucket: value("bucket").trim().replace(/^s3:\/\//, ""),
        accessKey: value("access"), secretKey: value("secret"), pathStyle: values.has("pathStyle"),
      } : undefined,
      remember: values.has("remember"),
    };
    event.currentTarget.reset();
    const controller = new AbortController();
    request.current = controller;
    setWaiting(true);
    setAttention("");
    setJob(undefined);
    try {
      const token = await openGoogle();
      if (!token) throw new Error("Could not verify this window. Restart Verk.");
      if (controller.signal.aborted) return;
      attempt.current = token;
      const expires = Date.now() + 600000;
      while (!controller.signal.aborted) {
        const status = await setup("status");
        if (controller.signal.aborted) return;
        if (status.failed || Date.now() > expires) throw new Error("Google verification expired. Try again.");
        if (status.verified) {
          attempt.current = "";
          const result = await setup<Response>("transfer", { action: "start", attempt: token, plan });
          setJob(result.transfer);
          return;
        }
        await new Promise(resolve => window.setTimeout(resolve, 1200));
      }
    } catch (error) {
      if (!controller.signal.aborted) setAttention(error instanceof Error ? error.message : "Unable to start transfer.");
    } finally {
      if (!controller.signal.aborted) setWaiting(false);
    }
  }

  async function control(action: "switch" | "cancel") {
    try {
      setAttention("");
      const response = await setup<Response>("transfer", { action, id: job?.id });
      setJob(response.transfer);
    } catch (error) {
      setAttention(error instanceof Error ? error.message : "Check the transfer status.");
    }
  }

  return <div className="space-y-3 border-t border-separator pt-4">
    <h3 className="font-semibold">Move or restore workspace</h3>
    {!moving && !waiting && job?.phase !== "complete" && <p className="text-muted">
      Change providers without creating a new workspace. Verk keeps your original data and creates a local encrypted backup.
    </p>}
    {job && <div className="space-y-2 rounded-lg border border-separator bg-surface p-3">
      <p role="status" className="font-medium">{labels[job.phase]}</p>
      {moving && job.total > 0 && <progress className="w-full accent-accent" aria-label="Transfer progress" max={job.total} value={job.done} />}
      {job.backup && <p className="break-all text-muted">Local backup · {job.backup}</p>}
      {job.phase === "failed" && <p role="alert">{job.message}</p>}
      {job.review && <div className="space-y-1 break-all">
        <p>{job.review.restore ? "Restoring" : "Snapshot from"} {new Date(job.review.snapshotAt).toLocaleString()} · {job.review.rows.toLocaleString()} {job.review.rows === 1 ? "row" : "rows"} · {job.review.files.toLocaleString()} {job.review.files === 1 ? "file" : "files"}</p>
        <p>{job.review.database ? "PostgreSQL → " + job.review.database : "Keep current PostgreSQL"}</p>
        <p>{job.review.bucket ? "Storage → s3://" + job.review.bucket : "Keep current storage"}</p>
        {job.phase === "review" && <p>{job.review.remember ? "Update the saved Drive connection." : "Leave Drive unchanged."}</p>}
      </div>}
      {job.phase === "review" && <p>Switch within two minutes or Verk will cancel. {job.review?.database && "Verk will stop accepting writes on the old database. "}Restart Verk on every device after switching.</p>}
      {moving && job.phase !== "switching" && <div className="flex flex-wrap gap-2">
        {job.phase === "review" && <Button variant="primary" onClick={() => void control("switch")}>Activate destination</Button>}
        <Button onClick={() => void control("cancel")}>Cancel transfer</Button>
      </div>}
      {job.phase === "complete" && <>
        <p>{job.remembered === true ? "Drive updated. Sign in with Google again." :
          (job.remembered === false ? "Drive update failed. " : "Drive was left unchanged. ") +
          "Enter your current database URL and bucket manually and save the connection if needed."}</p>
        <p>Reopen Verk on each device. Check your projects and attachments before retiring the original resources.</p>
        <Button onClick={() => void disconnect()}>Disconnect this session</Button>
      </>}
    </div>}
    {attention && <p role="alert">{attention}</p>}
    {waiting && <div className="space-y-2">
      <p role="status">Confirm the workspace owner in your browser.</p>
      <Button onClick={() => {
        request.current?.abort();
        if (attempt.current) void setup("profile", { action: "cancel", attempt: attempt.current }).catch(() => {});
        attempt.current = "";
        setWaiting(false);
      }}>Cancel verification</Button>
    </div>}
    {!moving && !waiting && job?.phase !== "complete" && (!opened ?
      <Button onClick={() => setOpened(true)}>Move or restore…</Button> :
      <form autoComplete="off" className="space-y-3" onSubmit={event => void begin(event)}>
        <label className="block">What would you like to move?
          <select value={mode} onChange={event => { setMode(event.target.value as Mode); setSelectedArchive(""); }} className={field}>
            {Object.entries(modes).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </label>
        {mode === "restore" && <>
          <label className="block">Local encrypted backup
            <select name="archive" required disabled={archiveState !== "ready" || archives.length === 0} className={field}
              value={selectedArchive} onChange={event => setSelectedArchive(event.target.value)}>
              <option disabled value="">Choose a backup</option>
              {archives.map(({name, label}) => <option key={name} value={name}>{label}</option>)}
            </select>
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <Button disabled={archiveState === "loading"} onClick={() => setRefreshId(id => id + 1)}>Refresh backups</Button>
            {archiveState === "loading" && <span role="status">Looking for backups…</span>}
            {archiveState === "error" && <span role="alert">Could not load backups. Try refreshing the list.</span>}
            {archiveState === "ready" && !archives.length && <span role="status">No compatible backups found. Use Create backup above to make one.</span>}
          </div>
          <p className="text-muted">Choose a backup of this workspace. Later changes stay on the old database. Review queued work before restoring and reconnect GitHub and source control afterward.</p>
        </>}
        {database ? <label className="block">Destination PostgreSQL URL
          <input className={field} name="database" type="password" autoComplete="new-password" placeholder="postgresql://…" required />
          <span className="text-muted">Use a direct connection to an empty PostgreSQL 16 or newer database.</span>
        </label> : <p>Keep the current database.</p>}
        {storage ? <fieldset className="grid min-w-0 gap-3 sm:grid-cols-2">
          <legend className="mb-2 font-medium">New private S3-compatible storage</legend>
          <label>Bucket name<input required name="bucket" className={field} placeholder="s3://my-new-bucket" /></label>
          <label>Region<input required name="region" className={field} placeholder="auto or us-east-1" /></label>
          <label className="sm:col-span-2">S3 endpoint<input required type="url" name="endpoint" className={field} placeholder="https://…" /></label>
          <label>Destination access key ID<input type="password" required autoComplete="new-password" name="access" className={field} /></label>
          <label>Destination secret access key<input type="password" required autoComplete="new-password" name="secret" className={field} /></label>
          <label className="sm:col-span-2"><input type="checkbox" name="pathStyle" defaultChecked /> Use path-style addressing</label>
          <p className="text-muted sm:col-span-2">Choose an unused workspace prefix. Retrying reuses matching files. Conflicting files stop the transfer.</p>
        </fieldset> : <p className="break-all">Keep {data?.bucket ?? "your current storage"} and its access keys.</p>}
        <p className="text-muted">Allow space for the backup on this computer{data?.databaseBytes != null &&
          " (current database and files total " + ((data.databaseBytes + data.bytes) / 1048576).toFixed(1) + " MiB before export)"}. Save edits and stop active agents first. Writes pause during the copy. You’ll review before switching.</p>
        <label className="block"><input type="checkbox" name="remember" /> Update my saved Google Drive connection after switching</label>
        <p className="text-muted">{driveDisclosure} Leave unchecked to keep Drive unchanged and reconnect manually.</p>
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" type="submit" disabled={backingUp || (restoring && (archiveState !== "ready" || !selectedArchive))}>Verify with Google and copy</Button>
          <Button onClick={() => { setOpened(false); setSelectedArchive(""); setAttention(""); }}>Close</Button>
        </div>
      </form>)}
  </div>;
}
