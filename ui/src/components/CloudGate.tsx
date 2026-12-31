import { DeviceBoard } from "./DeviceBoard";
import { TrialWorkspace } from "./TrialWorkspace";
import { createContext, useRef, useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useToast } from "./Toast";
import { useQueryClient } from "@tanstack/react-query";
import { Navigate, useLocation } from "react-router-dom";
import { useWorkspaceSession } from "../lib/workspaceSession";
import { WorkspaceLoading, WorkspaceUnavailable } from "./WorkspaceConnection";
import { invokeTauri } from "../lib/api";
import { DesktopTitlebar } from "./DesktopTitlebar";

const fragment = new URLSearchParams(location.hash.slice(1)).get("verk-setup");
const launchCode = fragment && /^[a-f0-9]{64}$/.test(fragment) ? fragment : null;
if (launchCode) history.replaceState(null, "", location.pathname + location.search);
sessionStorage.removeItem("verk.setup");
export const launchingWindow = Boolean(launchCode) || (location.port === "23817" && "__TAURI_INTERNALS__" in window);
export const personal = launchingWindow || location.port === "23817";
let capability: Promise<string> | undefined;

async function bootstrap(): Promise<string> {
  const code = launchCode ?? await invokeTauri<string>("setup_code");
  if (!code) throw new Error("Sign in from the main Verk window.");
  const response = await fetch("/api/setup/bootstrap", {
    method: "POST", cache: "no-store", headers: { "X-Verk-Setup": code },
  });
  if (!response.ok) throw new Error("Reopen Verk to start a new sign-in.");
  const { capability: value } = await response.json();
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value)) throw new Error("Unable to verify this window.");
  return value;
}

type Mode = "auto" | "create" | "existing";
type Saved = { id: string; label: string; available: boolean };
type Result = {
  workspaces?: Saved[];
  ownerMismatch?: boolean;
  cleanup?: "deleted" | "pending";
  next?: "choose" | "create" | "reset-complete" | "delete-complete";
  ready?: boolean;
  verified?: boolean;
  remembered?: boolean | null;
  attempt?: string;
  email?: string;
  failed?: boolean;
  url?: string;
  authorizeStorage?: boolean;
  needsDesktop?: boolean;
  error?: string;
};
export async function setup<T = Result>(path: string, data?: unknown, signal?: AbortSignal): Promise<T> {
  capability ??= bootstrap().catch((error) => { capability = undefined; throw error; });
  const ticket = await capability;
  const response = await fetch("/api/setup/" + path, {
    signal,
    method: data === undefined ? "GET" : "POST",
    cache: "no-store",
    headers: { "X-Verk-Setup": ticket, "Content-Type": "application/json" },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  if (response.status === 204) return {} as T;
  const result: T & Result = await response.json();
  if (!response.ok) throw new Error(result.error ?? "Connection failed. Check your settings.");
  return result;
}

export async function openGoogle(purpose?: "reset" | "delete") {
  const { url, attempt } = await setup("google", {purpose});
  if (!url || new URL(url).origin !== "https://accounts.google.com") throw new Error("Invalid Google sign-in address.");
  if (await invokeTauri("open_external_link", { url }) === null && !("__TAURI_INTERNALS__" in window)) {
    window.open(url, "_blank", "noopener,noreferrer");
  }
  return attempt;
}

export const driveDisclosure = "Verk saves your database URL, bucket name and workspace label in an encrypted connection in Google Drive. Anyone with access to Verk’s hidden app data can retrieve both the connection and its key.";
export const removalPrompt = "Remove this workspace from saved connections on all your devices? Your workspace, recovery key and signed-in devices will stay intact.";

export async function disconnect(next?: "create" | "choose") {
  await setup(next ? "disconnect?next=" + next : "disconnect", {});
  capability = undefined;
  history.replaceState(null, "", "/?disconnected");
  window.dispatchEvent(new Event("verk-signed-out"));
}

const inputStyle = "mt-1 block w-full rounded-md border border-separator bg-field-background px-3 py-2 text-[13px] text-foreground focus:border-accent focus:outline-none";
const primary = "w-full rounded-md bg-accent px-4 py-2.5 text-[13px] font-semibold text-accent-foreground disabled:opacity-60";
const secondary = "rounded-md border border-separator bg-surface px-3 py-2 text-[13px] text-foreground hover:bg-default";
type Step = "loading" | "google" | "waiting" | "choose" | "urls" | "storage" | "resume" | "ready";

type WorkspaceRequest = {action:"reset" | "delete"; attempt:string; confirmation:string};
export const WorkspaceOperation = createContext<(request: WorkspaceRequest) => void>(() => {});

export function CloudGate({ children }: { children: ReactNode }) {
  // Keep the operation visible even when the database revokes all sessions
  // and live updates would otherwise send the window back to login.
  const [operation, setOperation] = useState<{message:string; failed?:boolean}>();
  const changing = useRef(false);
  async function changeWorkspace(request: WorkspaceRequest) {
    if (changing.current) return;
    changing.current = true;
    setOperation({message:"Verifying the backup and applying your changes… Keep Verk open."});
    try {
      const result = await setup<{backup:string}>("workspace", request);
      queries.clear();
      setOperation({message:"Verified backup saved as " + result.backup + ". Verk is restarting."});
    } catch (error) {
      setOperation({failed:true, message:error instanceof Error ? error.message : "Couldn’t confirm completion. Reopen Verk to check your workspace."});
    }
  }
  const [signedOut,setSignedOut]=useState(location.search === "?disconnected");
  const queries=useQueryClient();
  useEffect(() => {
    const end=()=>{queries.clear();setSignedOut(true);};
    window.addEventListener("verk-signed-out",end);
    return ()=>window.removeEventListener("verk-signed-out",end);
  }, [queries]);
  const [intent, setIntent] = useState<"choose" | "create">();
  const [notice, setNotice] = useState("");
  const [device, setDevice] = useState(false);
  const [preview, setPreview] = useState(false);
  const [step, setStep] = useState<Step>(launchingWindow ? "loading" : "ready");
  const [email, setEmail] = useState("");
  const [db, setDb] = useState("");
  const [storageUrl, setStorageUrl] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [remember, setRemember] = useState(false);
  const [hasRecovery, setHasRecovery] = useState(false);
  const recoveryInput = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<Mode>("auto");
  const [saved, setSaved] = useState<Saved[]>([]);
  const [label, setLabel] = useState("");
  const [restoreFailed, setRestoreFailed] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const { toast } = useToast();
  const attempt = useRef<string | undefined>(undefined);
  const handleCleanup = useCallback((result: Result) => {
    if (!result.cleanup) return false;
    if (recoveryInput.current) recoveryInput.current.value = "";
    setSaved([]);
    setDb("");
    setStorageUrl("");
    setRemember(false);
    setHasRecovery(false);
    setLabel("");
    setRestoreFailed(false);
    setRestoring(false);
    setError("");
    setMode(result.cleanup === "deleted" ? "create" : "existing");
    setNotice(result.cleanup === "deleted"
      ? "Workspace deletion completed."
      : "Workspace cleanup is pending. Reconnect to the original workspace to retry.");
    setStep("urls");
    return true;
  }, []);
  const open = useCallback((result: Result) => {
    if (result.remembered === false) toast({
      title: "Workspace opened, but Verk couldn’t confirm it was saved for other devices.",
      description: "Retry in Account → Infrastructure.",
      tone: "warning", durationMs: 10000,
    });
    setDb("");
    setStorageUrl("");
    setStep("ready");
  }, [toast]);
  useEffect(() => {
    if (!launchingWindow || location.search === "?disconnected" || (step !== "loading" && step !== "waiting")) return;
    let cancelled = false;
    let timer: number;
    const expires = Date.now() + 600_000;
    const poll = async () => {
      try {
        const r = await setup("status");
        if (cancelled) return;
        if (r.ready) return open(r);
        if (r.needsDesktop) throw new Error("Reopen Verk from the desktop to connect.");
        if (r.email) {
          setEmail(r.email);
          if (mode !== "auto") { setStep("urls"); return; }
          setRestoring(true);
          try {
            const profile = await setup("restore", intent === "choose" ? {choose:true} : {});
            if (cancelled) return;
            if (handleCleanup(profile)) return;
            if (profile.ready) return open(profile);
            if (profile.workspaces) {
              setSaved(profile.workspaces);
              setRestoring(false);
              setStep("choose");
              return;
            }
          } catch {
            if (cancelled) return;
            setMode("existing");
            setRestoreFailed(true);
            setError("Could not restore your workspace. Sign in again or enter your connection details.");
          }
          setRestoring(false);
          setStep("urls");
          return;
        }
        if ((r.failed || Date.now() >= expires) && step === "waiting") throw new Error("Google sign-in was cancelled or expired.");
        if (step === "waiting") {
          timer = window.setTimeout(poll, 1200);
          return;
        }
        if (r.next === "reset-complete" || r.next === "delete-complete") {
          setNotice(r.next === "reset-complete" ? "Workspace reset." : "Workspace deleted.");
        } else setIntent(r.next);
        setStep("google");
      } catch (e) {
        if (cancelled) return;
        setError(e instanceof Error ? e.message : "Could not connect.");
        setStep(step === "waiting" ? "google" : "resume");
      }
    };
    void poll();
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [step, open, mode, intent, handleCleanup]);

  async function signIn(next: Mode = "auto") {
    setError(""); setBusy(true); setRestoring(false); setDb(""); setStorageUrl(""); setNotice("");
    try {
      attempt.current = await openGoogle();
      setMode(next); setLabel(""); setSaved([]);
      setDb(""); setStorageUrl(""); setRemember(false); setRestoreFailed(false); setHasRecovery(false);
      setStep("waiting");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not open Google."); }
    finally { setBusy(false); }
  }

  function enter(next: Mode) {
    setNotice("");
    if (recoveryInput.current) recoveryInput.current.value = "";
    setMode(next); setStep("urls"); setDb(""); setStorageUrl(""); setRemember(false);
    setLabel(""); setError(""); setRestoreFailed(false); setHasRecovery(false);
  }

  async function choose(id?: string) {
    setError(""); setBusy(true);
    try {
      const result = await setup("restore", id ? {id} : {choose:true});
      if (handleCleanup(result)) return;
      if (result.ready) return open(result);
      if (!result.workspaces) throw new Error();
      setNotice("");
      setSaved(result.workspaces); setDb(""); setStorageUrl(""); setStep("choose");
    } catch {
      setError("Could not open this workspace. Check your connection or sign in again.");
    } finally { setBusy(false); }
  }

  async function removeProfile(item: Saved) {
    if (!window.confirm(item.label + " · " + item.id.slice(-8) + "\n" + removalPrompt)) return;
    setBusy(true);
    try {
      await setup("profile", {action: "removeDuringSetup", id:item.id});
      setSaved(items => items.filter(entry => entry.id !== item.id));
      setError("");
    } catch { setError("Couldn’t confirm removal. Check your connection and try again."); }
    finally { setBusy(false); }
  }

  async function importRecovery(input: HTMLInputElement) {
    const file = input.files?.[0];
    const field = recoveryInput.current;
    if (!file || !field) return;
    input.value = "";
    field.value = "";
    setHasRecovery(false);
    setError("");
    setBusy(true);
    try {
      const key = file.size <= 256 ? (await file.text()).trim() : "";
      if (!/^[a-f0-9]{64}$/i.test(key)) throw new Error();
      field.value = key;
      setHasRecovery(true);
    } catch {
      setError("Choose the original text file exported by Verk.");
    } finally {
      setBusy(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const recoveryKey = String(form.get("recovery") ?? "").trim();
    const restoreDriveKey = remember && !!recoveryKey && form.has("restoreDriveKey");
    if (remember && recoveryKey && !restoreDriveKey) {
      setHasRecovery(true);
      setError("Confirm saving the verified key or uncheck Remember to connect once.");
      return;
    }
    setHasRecovery(false);
    for (const field of event.currentTarget.querySelectorAll<HTMLInputElement>("input[type=password][name]")) field.value = "";
    setBusy(true); setError("");
    try {
      const parsed = new URL(storageUrl.trim());
      const bucket = parsed.protocol === "s3:" ? parsed.hostname : parsed.pathname.split("/").filter(Boolean)[0] ?? parsed.hostname.split(".s3.")[0];
      const result = await setup("connect", {
        databaseUrl: db.trim(), storageUrl: storageUrl.trim(), remember, mode,
        label: remember && label.trim() ? label.trim() : undefined,
        recoveryKey, restoreDriveKey,
        storage: step === "storage" ? {
          bucket, endpoint: form.get("endpoint"), region: form.get("region"),
          accessKey: form.get("access"), secretKey: form.get("secret"),
          pathStyle: form.has("pathStyle"),
        } : undefined,
      });
      if (handleCleanup(result)) return;
      if (result.authorizeStorage) setStep("storage");
      else if (result.ready) open(result);
    } catch (e) { setDb(""); setStep("urls"); setError(e instanceof Error ? e.message : "Could not connect."); }
    finally { setBusy(false); }
  }

  if (signedOut) return <><DesktopTitlebar /><main className="grid h-full place-items-center">Signed out. {"__TAURI_INTERNALS__" in window ? "Reopening Verk…" : "Start Verk again to sign in."}</main></>;
  if (device && (step === "google" || step === "resume")) return <div className="flex h-dvh flex-col bg-background text-foreground">
    <DesktopTitlebar />
    <main className="flex-1 overflow-y-auto"><DeviceBoard onExit={() => setDevice(false)} /></main>
  </div>;
  if (preview && step === "google") return <div className="flex h-dvh flex-col bg-background text-foreground">
    <DesktopTitlebar />
    <TrialWorkspace onExit={() => setPreview(false)} />
  </div>;
  if (operation) return <div className="flex h-dvh flex-col bg-background text-foreground">
    <DesktopTitlebar />
    <main className="m-auto max-w-md space-y-4 p-6 text-center">
      <p role={operation.failed ? "alert" : "status"}>{operation.message}</p>
      {operation.failed && <button className={secondary} onClick={() => {
        changing.current = false; setOperation(undefined);
      }}>Return to Verk</button>}
    </main>
  </div>;
  if (step === "ready") return <WorkspaceOperation.Provider value={changeWorkspace}>{children}</WorkspaceOperation.Provider>;
  if (restoring || step === "loading") return <div className="flex h-dvh flex-col overflow-auto bg-background">
    <DesktopTitlebar />
    <WorkspaceLoading phase={restoring ? "restoring" : "checking"} />
  </div>;
  return <div className="flex h-dvh flex-col bg-background text-foreground">
    <DesktopTitlebar />
    <main className="grid flex-1 place-items-center overflow-auto p-6">
      <section className="w-full min-w-0 max-w-md rounded-xl border border-separator bg-surface p-5 shadow-sm sm:p-8">
        <div className="mb-6 flex items-center gap-2 text-[16px] font-semibold"><img src="/icon.svg" alt="" width="28" height="28" /> Verk</div>
        {notice && <p role="status" className="mb-4 rounded-lg border border-separator bg-background p-3 text-[13px]">
          <strong>{notice}</strong> Find your verified backup in the backups folder in Verk’s data directory on the computer where you started this operation.
        </p>}
        {(step === "google" || step === "waiting" || step === "resume") && <>
          <h1 className="text-xl font-semibold">{step === "resume" ? "Reconnect your workspace" : intent === "create" ? "Start fresh" : intent === "choose" ? "Switch workspace" : "Welcome to Verk"}</h1>
          <p className="mb-4 mt-2 text-[14px] leading-relaxed text-muted">{intent === "create" ? "Sign in with Google to set up an empty workspace. Your other workspaces stay intact." : intent === "choose" ? "Sign in with Google to choose a saved workspace." : "Continue with Google to open a saved workspace. When you fully quit Verk, you’ll need to sign in again."}</p>
          {step !== "waiting" && <div className="mb-5 grid gap-2">
            <button className={primary} disabled={busy} onClick={() => void signIn(intent === "create" ? "create" : "auto")}>Continue with Google</button>
            {intent ? <button className={secondary} disabled={busy} onClick={() => setIntent(undefined)}>Back to welcome</button>
              : <button className={secondary} disabled={busy} onClick={() => void signIn("create")}>Create a new workspace</button>}
            <button className={secondary} disabled={busy} onClick={() => void signIn("existing")}>Connect an existing workspace</button>
          </div>}
          {"__TAURI_INTERNALS__" in window && step !== "waiting" && <button type="button" className="mb-3 w-full rounded-lg border border-separator bg-background p-3 text-left text-[13px] hover:bg-default focus-visible:outline-accent" onClick={() => setDevice(true)}>
            <span className="flex justify-between font-semibold">Plan a temporary task <span aria-hidden>→</span></span>
            <span className="text-muted">Work offline in this window. Copy your notes before reloading or quitting.</span>
          </button>}
          {step === "google" && <button type="button" className="mb-4 w-full rounded-lg border border-separator bg-background p-3 text-left text-[13px] hover:bg-default focus-visible:outline-accent" onClick={() => setPreview(true)}>
            <span className="flex justify-between font-semibold">Try a sample workspace <span aria-hidden>→</span></span>
            <span className="mt-1 block text-[12px] text-muted">Explore a handoff without signing in or connecting storage.</span>
          </button>}
          <details className="mb-5 text-[13px] leading-relaxed text-muted">
            <summary className="cursor-pointer font-medium text-foreground">What do I need for my own workspace?</summary>
            <ol className="mt-2 list-decimal space-y-1 pl-4">
              <li>A Google account to sign in.</li>
              <li>A dedicated PostgreSQL 16+ database and direct connection URL.</li>
              <li>A private S3 bucket with an endpoint, region and access keys.</li>
            </ol>
            <p className="mt-2">Already saved your workspace? Sign in with the same Google account.</p>
          </details>
          {step === "resume" && <button className={primary + " mb-3"} onClick={() => { setError(""); setStep("loading"); }}>Retry connection</button>}
          {step === "waiting" && <p role="status" className="mb-3 text-[13px]">Complete sign-in in your browser, then return here.</p>}
          {step === "waiting" && <button className={primary} disabled={busy} onClick={() => void signIn(mode)}>Open Google again</button>}
          {step === "waiting" && <button className={secondary + " mt-3 w-full"} disabled={busy} onClick={() => {
            const id = attempt.current;
            if (id) void setup("profile", {action:"cancel", attempt:id}).catch(() => {});
            setStep("google"); setMode("auto"); setRestoring(false); setEmail("");
          }}>Cancel sign-in</button>}
        </>}
        {step === "choose" && <>
          <h1 className="text-xl font-semibold">Choose a workspace</h1>
          <div className="mt-2 flex items-center justify-between gap-2 text-[13px] text-muted">
            <span className="truncate">{email}</span>
            <button className="shrink-0 text-accent" disabled={busy} onClick={() => void signIn()}>Switch account</button>
          </div>
          <ul className="my-5 space-y-2">
            {saved.map(item => <li key={item.id} className="flex items-center gap-2 rounded-lg border border-separator bg-background pr-3">
              <button disabled={busy || !item.available} onClick={() => void choose(item.id)}
                className="min-w-0 flex-1 rounded-lg p-3 text-left hover:bg-default">
                <span className="block break-words text-[14px] font-semibold">{item.label}</span>
                <span className="text-[12px] text-muted">{item.id.slice(-8)}{!item.available && " · Reconnect manually"}</span>
              </button>
              <button disabled={busy} className="text-[12px] text-danger" aria-label={"Remove saved connection for " + item.label}
                onClick={() => void removeProfile(item)}>Remove</button>
            </li>)}
          </ul>
          {!saved.length && <p role="status" className="mb-4 text-muted">No saved workspaces.</p>}
          {busy && <p role="status" className="mb-3 text-muted">Updating workspace…</p>}
          <div className="grid gap-2">
            <button disabled={busy} className={secondary} onClick={() => enter("create")}>Create a new workspace</button>
            <button disabled={busy} className={secondary} onClick={() => enter("existing")}>Connect an existing workspace</button>
          </div>
        </>}
        {(step === "urls" || step === "storage") && <form onSubmit={submit} autoComplete="off" className="space-y-4 text-[13px]">
          <h1 className="text-xl font-semibold">{step === "storage" ? "Authorize storage" : mode === "create" ? "Create a new workspace" : mode === "existing" ? "Connect an existing workspace" : "Connect your workspace"}</h1>
          <p className="flex justify-between gap-2 text-muted"><span className="truncate">{email}</span><button type="button" disabled={busy} className="shrink-0 text-accent" onClick={() => void signIn(mode)}>Switch account</button></p>
          {step === "urls" && <>
            <div className="flex flex-wrap gap-3">
              <button type="button" disabled={busy} className="text-accent" onClick={() => void choose()}>{restoreFailed ? "Manage saved connections" : "Saved workspaces"}</button>
              {mode !== "create" && <button type="button" disabled={busy} className="text-accent" onClick={() => enter("create")}>Start fresh</button>}
              {mode !== "existing" && <button type="button" disabled={busy} className="text-accent" onClick={() => enter("existing")}>Use existing workspace</button>}
            </div>
            {mode === "create" && <p className="text-muted">Use an empty database and a private bucket. Your other workspaces stay intact.</p>}
            {mode === "existing" && <p className="text-muted">Use the database and bucket for your existing workspace. Verk won’t create a new one.</p>}
          </>}
          {step === "urls" ? <>
            <label className="block">PostgreSQL URL<input className={inputStyle} type="password" autoComplete="new-password" placeholder="postgresql://…" value={db} onChange={e=>setDb(e.target.value)} required /></label>
            <p className="text-[12px] text-muted">Use a direct connection. Keep this URL private because it grants database access.</p>
            <label className="block">S3 storage URL<input className={inputStyle} placeholder="s3://my-verk-storage" value={storageUrl} onChange={e=>setStorageUrl(e.target.value)} required /></label>
            {mode !== "create" && <details>
              <summary className="cursor-pointer text-muted">Recover with an offline key</summary>
              <label className="mt-2 block">Open an exported key file
                <input type="file" accept=".txt,text/plain" disabled={busy} className={inputStyle}
                  onChange={event => void importRecovery(event.currentTarget)} />
              </label>
              {hasRecovery && <p role="status" className="mt-2 text-xs text-success">Recovery key loaded. Connect to verify it.</p>}
              <label className="mt-2 block">Recovery key
                <input ref={recoveryInput} type="password" name="recovery" autoComplete="new-password"
                  placeholder="Or paste the key here" className={inputStyle} readOnly={busy}
                  onChange={event => setHasRecovery(!!event.target.value.trim())} />
              </label>
            </details>}
          </> : <>
            <p className="text-muted">One-time setup for {storageUrl}. Verk encrypts these credentials for your other computers.</p>
            <label className="block">Endpoint<input className={inputStyle} name="endpoint" type="url" placeholder="https://s3.us-east-1.amazonaws.com" required /></label>
            <label className="block">Region<input className={inputStyle} name="region" placeholder="us-east-1 or auto" required /></label>
            <label className="block">Access key ID<input className={inputStyle} name="access" type="password" required /></label>
            <label className="block">Secret access key<input className={inputStyle} name="secret" type="password" autoComplete="new-password" required /></label>
            <label className="flex gap-2"><input name="pathStyle" type="checkbox" defaultChecked />Use path-style addressing</label>
            <button type="button" disabled={busy} className="text-accent" onClick={()=>setStep("urls")}>Back to connection details</button>
          </>}
          <div className="border-t border-separator pt-4">
            <label className="flex items-center gap-2 font-medium">
              <input type="checkbox" className="accent-accent" checked={remember} disabled={busy}
                aria-describedby="drive-disclosure" onChange={event => setRemember(event.target.checked)} />
              Remember my workspace across devices
            </label>
            <p className="mt-1.5 text-[12px] leading-relaxed text-muted" id="drive-disclosure">
              {driveDisclosure} Saving updates only this workspace. Leave unchecked to connect once.
            </p>
            {remember && <label className="mt-3 block">Saved workspace name
              <input className={inputStyle} disabled={busy} placeholder="Optional, e.g. Engineering" maxLength={60}
                value={label} onChange={event => setLabel(event.target.value)} />
            </label>}
            {remember && hasRecovery && <label className="mt-3 flex items-start gap-2">
              <input type="checkbox" className="mt-1 accent-accent" name="restoreDriveKey" required disabled={busy} />
              Save the verified recovery key to Google Drive if missing. Verk will never replace an existing key.
            </label>}
          </div>
          <button disabled={busy} className={primary}>{busy ? "Connecting…" : step === "urls" ? mode === "create" ? "Continue to storage" : "Connect workspace" : "Finish setup"}</button>
        </form>}
        {error && <p role="alert" className="mt-4 text-[13px] text-danger">{error}</p>}
      </section>
    </main>
  </div>;
}

export function WorkspaceHome() {
  const { state } = useLocation();
  const session = useWorkspaceSession();
  const { data } = session;
  if (!data) return <WorkspaceUnavailable session={session}>
    {launchingWindow && !session.recoverable && !session.isPaused &&
      <button className={secondary} onClick={() => void disconnect()}>Disconnect this computer</button>}
  </WorkspaceUnavailable>;
  const target = data.teams[0] ? "/t/" + data.teams[0].slug + "/today"
    : data.workspaces[0] ? "/w/" + data.workspaces[0].id + "/directory" : "/onboarding";
  const identifier = state?.identifier;
  return <Navigate replace to={typeof identifier === "string" && /^[a-z0-9_]+-[1-9]\d*$/i.test(identifier)
    ? "/resolve/issue/" + identifier : target} />;
}

export function LiveUpdates() {
  const queries = useQueryClient();
  const [down, setDown] = useState(false);
  useEffect(() => {
    let stopped = false, failures = 0, retry = 0, refresh = 0;
    let socket: WebSocket;
    function connect() {
      socket = new WebSocket("ws://" + location.host + "/api/events/ws");
      socket.onopen = () => { failures = 0; setDown(false); };
      socket.onmessage = () => {
        if (!refresh) refresh = window.setTimeout(() => {
          refresh = 0;
          void queries.invalidateQueries({ predicate: query => query.queryKey[0] !== "me" });
          // Avoid restarting a slow session check or bypassing its retry delay.
          if (queries.getQueryState(["me"])?.status === "success") {
            void queries.invalidateQueries({ queryKey: ["me"], exact: true }, { cancelRefetch: false });
          }
        }, 300);
      };
      socket.onclose = () => {
        if (stopped) return;
        setDown(true);
        retry = window.setTimeout(connect, Math.min(30000, 1000 * 2 ** failures++));
      };
    }
    connect();
    return () => { stopped = true; clearTimeout(retry); clearTimeout(refresh); socket.close(); };
  }, [queries]);
  return down ? <div className="shrink-0 bg-warning-soft px-3 py-1 text-center text-[12px] text-warning-soft-foreground" role="status">Live updates disconnected. Reconnecting…</div> : null;
}
