import { DeviceBoard } from "./DeviceBoard";
import { TrialWorkspace } from "./TrialWorkspace";
import { useRef, useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useToast } from "./Toast";
import { useQueryClient } from "@tanstack/react-query";
import { Navigate, useLocation } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { apiFetch, invokeTauri } from "../lib/api";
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

type Result = {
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
export async function setup<T = Result>(path: string, data?: unknown): Promise<T> {
  capability ??= bootstrap().catch((error) => { capability = undefined; throw error; });
  const ticket = await capability;
  const response = await fetch("/api/setup/" + path, {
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

export async function openGoogle() {
  const { url, attempt } = await setup("google", {});
  if (!url || new URL(url).origin !== "https://accounts.google.com") throw new Error("Invalid Google sign-in address.");
  if (await invokeTauri("open_external_link", { url }) === null && !("__TAURI_INTERNALS__" in window)) {
    window.open(url, "_blank", "noopener,noreferrer");
  }
  return attempt;
}

export const driveDisclosure = "Verk saves your encrypted database URL and bucket name in Google Drive. Anyone with access to Verk’s hidden app data can retrieve both the connection and its key.";
export const removalPrompt = "Remove the saved connection for this Google account? Your workspace, recovery key and signed-in devices will stay intact.";

export async function disconnect() {
  await setup("disconnect", {});
  capability = undefined;
  history.replaceState(null, "", "/?disconnected");
  window.dispatchEvent(new Event("verk-signed-out"));
}

const inputStyle = "mt-1 block w-full rounded-md border border-separator bg-field-background px-3 py-2 text-[13px] text-foreground focus:border-accent focus:outline-none";
const primary = "w-full rounded-md bg-accent px-4 py-2.5 text-[13px] font-semibold text-accent-foreground disabled:opacity-60";
const secondary = "rounded-md border border-separator bg-surface px-3 py-2 text-[13px] text-foreground hover:bg-default";
type Step = "loading" | "google" | "waiting" | "urls" | "storage" | "resume" | "ready";

export function CloudGate({ children }: { children: ReactNode }) {
  const [signedOut,setSignedOut]=useState(location.search === "?disconnected");
  const queries=useQueryClient();
  useEffect(() => {
    const end=()=>{queries.clear();setSignedOut(true);};
    window.addEventListener("verk-signed-out",end);
    return ()=>window.removeEventListener("verk-signed-out",end);
  }, [queries]);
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
  const [manual, setManual] = useState(false);
  const [restoreFailed, setRestoreFailed] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const { toast } = useToast();
  const attempt = useRef<string | undefined>(undefined);
  const open = useCallback((result: Result) => {
    if (result.remembered === false) toast({
      title: "Connected, but Verk could not verify the saved Google Drive connection.",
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
          if (manual) { setStep("urls"); return; }
          setRestoring(true);
          try {
            const profile = await setup("restore", {});
            if (cancelled) return;
            if (profile.ready) return open(profile);
          } catch (e) {
            if (cancelled) return;
            setRestoreFailed(true);
            setError(e instanceof Error ? e.message : "Could not restore the saved connection.");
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
        setStep("google");
      } catch (e) {
        if (cancelled) return;
        setError(e instanceof Error ? e.message : "Could not connect.");
        setStep(step === "waiting" ? "google" : "resume");
      }
    };
    void poll();
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [step, open, manual]);

  async function signIn(skipRestore = false) {
    setError(""); setBusy(true); setRestoring(false); setDb(""); setStorageUrl("");
    try {
      attempt.current = await openGoogle();
      setManual(skipRestore);
      setDb(""); setStorageUrl(""); setRemember(false); setRestoreFailed(false); setHasRecovery(false);
      setStep("waiting");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not open Google."); }
    finally { setBusy(false); }
  }

  async function removeProfile() {
    if (!window.confirm(removalPrompt)) return;
    setBusy(true);
    try {
      await setup("profile", {action: "removeDuringSetup"});
      setRestoreFailed(false); setError(""); setRemember(false);
    } catch { setError("Could not verify removal. Check Google Drive access and try again."); }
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
        databaseUrl: db.trim(), storageUrl: storageUrl.trim(), remember,
        recoveryKey, restoreDriveKey,
        storage: step === "storage" ? {
          bucket, endpoint: form.get("endpoint"), region: form.get("region"),
          accessKey: form.get("access"), secretKey: form.get("secret"),
          pathStyle: form.has("pathStyle"),
        } : undefined,
      });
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
  if (step === "ready") return children;
  return <div className="flex h-dvh flex-col bg-background text-foreground">
    <DesktopTitlebar />
    <main className="grid flex-1 place-items-center overflow-auto p-6">
      <section className="w-full max-w-md rounded-xl border border-separator bg-surface p-8 shadow-sm">
        <div className="mb-6 flex items-center gap-2 text-[16px] font-semibold"><span aria-hidden className="grid size-7 place-items-center rounded-lg bg-accent text-accent-foreground">V</span> Verk</div>
        {restoring ? <p role="status">Checking Google Drive for your workspace…</p>
          : step === "loading" && <p role="status">Connecting your workspace…</p>}
        {!restoring && (step === "google" || step === "waiting" || step === "resume") && <>
          <h1 className="text-xl font-semibold">{step === "resume" ? "Reconnect your workspace" : "Welcome to Verk"}</h1>
          <p className="mb-4 mt-2 text-[14px] leading-relaxed text-muted">Continue with Google to open a saved workspace. When you fully quit Verk, you’ll need to sign in again.</p>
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
              <li>A Google account for sign-in and your workspace key in Drive.</li>
              <li>A dedicated PostgreSQL 16+ database and direct connection URL.</li>
              <li>A private S3 bucket with an endpoint, region and access keys.</li>
            </ol>
            <p className="mt-2">Already saved a connection to Drive? Continue with the same Google account.</p>
          </details>
          {step === "resume" && <button className={primary + " mb-3"} onClick={() => { setError(""); setStep("loading"); }}>Retry connection</button>}
          {step === "waiting" && <p role="status" className="mb-3 text-[13px]">Complete sign-in in your browser, then return here.</p>}
          <button className={primary} disabled={busy} onClick={() => void signIn()}>{step === "waiting" ? "Open Google again" : "Continue with Google"}</button>
          {step === "waiting" && <button className={secondary + " mt-3 w-full"} disabled={busy} onClick={() => {
            const id = attempt.current;
            if (id) void setup("profile", {action:"cancel", attempt:id}).catch(() => {});
            setStep("google"); setRestoring(false); setEmail("");
          }}>Cancel sign-in</button>}
          {step !== "waiting" && <button className="mt-3 w-full rounded-md py-1 text-[13px] text-accent" disabled={busy} onClick={() => void signIn(true)}>Sign in and enter connection details manually</button>}
        </>}
        {(step === "urls" || step === "storage") && <form onSubmit={submit} autoComplete="off" className="space-y-4 text-[13px]">
          <h1 className="text-xl font-semibold">{step === "urls" ? "Connect your workspace" : "Authorize storage"}</h1>
          <p className="flex justify-between gap-2 text-muted"><span className="truncate">{email}</span><button type="button" disabled={busy} className="shrink-0 text-accent" onClick={() => void signIn(manual)}>Switch account</button></p>
          {step === "urls" && restoreFailed && <button type="button" disabled={busy} className="text-danger" onClick={() => void removeProfile()}>Remove saved Drive connection</button>}
          {step === "urls" ? <>
            <label className="block">PostgreSQL URL<input className={inputStyle} type="password" autoComplete="new-password" placeholder="postgresql://…" value={db} onChange={e=>setDb(e.target.value)} required /></label>
            <p className="text-[12px] text-muted">Use a direct connection. Keep this URL private because it grants database access.</p>
            <label className="block">S3 storage URL<input className={inputStyle} placeholder="s3://my-verk-storage" value={storageUrl} onChange={e=>setStorageUrl(e.target.value)} required /></label>
            <details>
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
            </details>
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
              {driveDisclosure} This replaces any previously saved connection. Leave unchecked to connect once without changing Drive.
            </p>
            {remember && hasRecovery && <label className="mt-3 flex items-start gap-2">
              <input type="checkbox" className="mt-1 accent-accent" name="restoreDriveKey" required disabled={busy} />
              Save the verified recovery key to Google Drive if missing. Verk will never replace an existing key.
            </label>}
          </div>
          <button disabled={busy} className={primary}>{busy ? "Connecting…" : step === "urls" ? "Connect workspace" : "Finish setup"}</button>
        </form>}
        {error && <p role="alert" className="mt-4 text-[13px] text-danger">{error}</p>}
      </section>
    </main>
  </div>;
}

export function WorkspaceHome() {
  const { state } = useLocation();
  const {data, isError, refetch} = useQuery({
    queryKey: ["me"],
    queryFn: () => apiFetch<{ teams: {slug:string}[]; workspaces:{id:string}[] }>("/api/auth/me"),
    retry: false,
  });
  if (isError) return <main className="m-auto grid gap-3">
    <p>Unable to open your workspace. Check your connection or sign in again.</p>
    <button className={primary} onClick={() => void refetch()}>Retry</button>
    {launchingWindow ? <button className={secondary} onClick={() => void disconnect()}>Disconnect this computer</button>
      : <p>Sign in from the main Verk window on this computer.</p>}
  </main>;
  if (!data) return <p role="status" className="m-auto">Opening workspace…</p>;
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
        if (!refresh) refresh = window.setTimeout(() => { refresh = 0; void queries.invalidateQueries({refetchType:"active"}); }, 300);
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
