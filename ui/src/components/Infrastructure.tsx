import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiFetch, invokeTauri } from "../lib/api";
import { WorkspaceManagement } from "./WorkspaceManagement";
import { WorkspaceMigration } from "./WorkspaceMigration";
import { Button } from "./UI";
import { launchingWindow, driveDisclosure, openGoogle, removalPrompt, setup } from "./CloudGate";

function storageSize(bytes: number) {
  if (bytes < 1024) return bytes + (bytes === 1 ? " byte" : " bytes");
  if (bytes < 1048576) return (bytes / 1024).toFixed(1) + " KiB";
  if (bytes < 1073741824) return (bytes / 1048576).toFixed(2) + " MiB";
  return (bytes / 1073741824).toFixed(2) + " GiB";
}

export function Infrastructure() {
  const [backingUp, setBackingUp] = useState(false);
  const [backupRevision, setBackupRevision] = useState(0);
  const [message, setMessage] = useState("");
  const query = useQuery({
    queryKey: ["infrastructure"],
    enabled: launchingWindow,
    queryFn: () => apiFetch<{installationId?:string;bucket:string; version:string; latency:number; bytes:number;databaseBytes?:number;files?:number;pending?:number;drive?:{saved:boolean;checked:number}}>("/api/setup/infrastructure"),
    refetchInterval: 60000,
  });
  if (!launchingWindow) return null;
  const data = query.data;
  async function backup() {
    if (backingUp) return;
    setBackingUp(true);
    setMessage("Preparing an encrypted backup…");
    try {
      const result = await invokeTauri<{path:string}>("trigger_local_backup", { preUpgrade:false });
      if (result) setBackupRevision(revision => revision + 1);
      setMessage(result ? "Saved to " + result.path : "Run verk backup from the CLI to export a backup.");
    } catch { setMessage("Check database access, disk space and storage permissions."); }
    finally { setBackingUp(false); }
  }
  return <>
  <WorkspaceManagement id={data?.installationId} />
  <section className="space-y-4 rounded-lg border border-separator bg-background p-5 text-[13px]">
    <h2 className="text-[14px] font-semibold">Infrastructure</h2>
    {data ? <dl className="grid grid-cols-2 gap-2">
      <dt className="text-muted">PostgreSQL</dt><dd>{data.version} · {data.latency} ms</dd>
      {data.databaseBytes != null && <><dt className="text-muted">Database size</dt><dd>{storageSize(data.databaseBytes)}</dd></>}
      <dt className="text-muted">Private storage</dt><dd className="break-all">{data.bucket}</dd>
      <dt className="text-muted">Stored files</dt><dd>{data.files != null && data.files + (data.files === 1 ? " file · " : " files · ")}{storageSize(data.bytes)}{data.pending ? " · " + data.pending + " pending" : ""}</dd>
      <dt className="text-muted">Drive connection</dt><dd>{data.drive ? (data.drive.saved ? "Saved" : "Removed") + " · " + new Date(data.drive.checked).toLocaleString() : "Not verified this session"}</dd>
      <dt className="text-muted">Device sign-in</dt><dd>Until Verk quits</dd>
    </dl> : <p role="status">{query.isError ? "Connection unavailable" : "Checking connection…"}</p>}
    <div className="flex flex-wrap gap-2">
      <Button variant="secondary" loading={query.isFetching} onClick={() => void query.refetch()}>Check connection</Button>
      <Button variant="secondary" loading={backingUp} onClick={() => void backup()}>Create backup</Button>
    </div>
    {message && <p role="status" className="break-all">{message}</p>}
    <WorkspaceMigration data={data} backupRevision={backupRevision} backingUp={backingUp} />
    <DriveConnection refresh={query.refetch} />
  </section></>;
}


type Change =
  | { action: "save"; databaseUrl?: string }
  | { action: "remove" }
  | { action: "export" }
  | { action: "rotateStorage"; accessKey: string; secretKey: string };
type PendingChange = Change & { attempt: string };
const keyInput = "mt-1 block w-full rounded-md border border-separator bg-field-background px-3 py-2 text-foreground focus:border-accent";

function DriveConnection({refresh}: {refresh: () => unknown}) {
  const [url, setUrl] = useState("");
  const [pending, setPending] = useState<PendingChange | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function begin(change: Change) {
    const prompt = change.action === "export" ? "Verify your Google account to export the recovery key. Store it offline, separate from your backups."
      : change.action === "remove" ? removalPrompt
      : change.action === "rotateStorage" ? "Test and replace S3 credentials for this workspace on all devices?"
      : "Save this workspace for Google sign-in on other devices? Your other saved workspaces stay intact.";
    if (!window.confirm(prompt)) return;
    setBusy(true);
    setMessage("");
    try {
      const attempt = await openGoogle();
      if (!attempt) throw new Error("Restart Verk and try again.");
      setPending({ ...change, attempt });
      setUrl("");
      setMessage("Confirm your Google account in the browser to continue.");
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Could not open Google.");
    } finally { setBusy(false); }
  }

  useEffect(() => {
    if (!pending) return;
    let cancelled = false;
    let timer: number;
    const expires = Date.now() + 600_000;
    async function poll(request: PendingChange) {
      try {
        const status = await setup("status");
        if (cancelled) return;
        if (status.failed || Date.now() >= expires) throw new Error("Google sign-in failed or expired.");
        if (!status.verified) {
          timer = window.setTimeout(() => void poll(request), 1200);
          return;
        }
        setBusy(true);
        if (request.action === "export") {
          setMessage("Choose a private destination…");
          const saved = await invokeTauri<boolean>("export_recovery_key", {attempt: request.attempt});
          setMessage(saved ? "Recovery key exported. Keep it separate from backups." : "No recovery key exported.");
          setPending(null);
          setBusy(false);
          return;
        }
        setMessage(request.action === "rotateStorage" ? "Testing S3 credentials…" : "Updating Google Drive…");
        await setup("profile", request);
        if (cancelled) return;
        setMessage(request.action === "rotateStorage"
          ? "S3 credentials updated. Restart Verk on every device before retiring the old keys."
          : request.action === "remove"
          ? "Saved connection removed. Your recovery key and current session are unchanged."
          : request.databaseUrl
            ? "New connection saved to Drive. Sign in again on each device to use the updated URL."
            : "Connection saved. Use this Google account to open Verk on another device.");
      } catch (e) {
        if (cancelled) return;
        setMessage(request.action === "export" && e === "Choose a new private file"
          ? "Choose a new filename in a writable private folder. Verk will not overwrite a recovery key."
          : e instanceof Error ? e.message : request.action === "export"
            ? "Recovery export failed. Check Google Drive access and try again."
            : "Could not update the connection.");
      }
      void refresh();
      setPending(null);
      setBusy(false);
    }
    void poll(pending);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [pending, refresh]);

  return <div className="space-y-3 border-t border-separator pt-4">
    <h3 className="font-semibold">Sign in on other devices</h3>
    <p className="leading-relaxed text-muted">{driveDisclosure} Confirm your Google account to save or remove this connection.</p>
    <details>
      <summary className="cursor-pointer text-accent">Update a changed database URL</summary>
      <label className="mt-2 block">New PostgreSQL URL
        <input type="password" autoComplete="new-password" disabled={busy || !!pending}
          className={keyInput}
          value={url} placeholder="postgresql://…" onChange={event => setUrl(event.target.value)} />
      </label>
      <p className="mt-1 text-[12px] text-muted">Leave blank to save the current connection. Changes apply at the next Google sign-in.</p>
    </details>
    <div className="flex flex-wrap gap-2">
      <Button disabled={busy || !!pending} onClick={() => void begin({action:"save",databaseUrl:url.trim() || undefined})}>{url.trim() ? "Save updated connection" : "Save connection to Drive"}</Button>
      {"__TAURI_INTERNALS__" in window && <Button disabled={busy || !!pending} onClick={() => void begin({action:"export"})}>Export recovery key</Button>}
      <Button disabled={busy || !!pending} onClick={() => void begin({action:"remove"})}>Remove from Drive</Button>
      {pending && !busy && <Button onClick={() => {
        void setup("profile", {action:"cancel", attempt:pending.attempt}).catch(() => {});
        setPending(null); setMessage("");
      }}>Cancel</Button>}
    </div>
    <details>
      <summary className="cursor-pointer text-accent">Replace S3 access keys</summary>
      <form className="mt-2 space-y-2" autoComplete="off" onSubmit={event => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        event.currentTarget.reset();
        void begin({action:"rotateStorage", accessKey:String(form.get("access")), secretKey:String(form.get("secret"))});
      }}>
        <p className="text-[12px] text-muted">Verk tests the new keys against your current bucket and saves them encrypted in PostgreSQL. Restart Verk on each device before revoking the old keys.</p>
        <label className="block">New access key ID<input className={keyInput} type="password" autoComplete="new-password" name="access" required disabled={busy || !!pending} /></label>
        <label className="block">New secret access key<input className={keyInput} type="password" autoComplete="new-password" name="secret" required disabled={busy || !!pending} /></label>
        <Button type="submit" disabled={busy || !!pending}>Test and replace S3 keys</Button>
      </form>
    </details>
    {message && <p role="status">{message}</p>}
  </div>;
}
