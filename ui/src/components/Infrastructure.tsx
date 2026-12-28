import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiFetch, invokeTauri } from "../lib/api";
import { Button } from "./UI";
import { launchingWindow, disconnect } from "./CloudGate";

export function Infrastructure() {
  const [message, setMessage] = useState("");
  const query = useQuery({
    queryKey: ["infrastructure"],
    enabled: launchingWindow,
    queryFn: () => apiFetch<{bucket:string; version:string; latency:number; bytes:number; saved:boolean}>("/api/setup/infrastructure"),
    refetchInterval: 60000,
  });
  if (!launchingWindow) return null;
  const data = query.data;
  async function recovery() {
    if (!window.confirm("This file can unlock your backups and encrypted credentials. Save it offline in a private location.")) return;
    try {
      const saved = await invokeTauri<boolean>("export_recovery_key");
      if (saved) setMessage("Recovery key exported. Keep it separate from your backups.");
      if (saved === null) setMessage("Open Verk desktop to export a recovery key.");
    } catch { setMessage("Unlock your system keychain and choose a new file."); }
  }
  async function backup() {
    setMessage("Preparing an encrypted backup…");
    try {
      const result = await invokeTauri<{path:string}>("trigger_local_backup", { preUpgrade:false });
      setMessage(result ? "Saved to " + result.path : "Run verk backup from the CLI to export a backup.");
    } catch { setMessage("Check PostgreSQL client tools, disk space and storage permissions."); }
  }
  return <section className="space-y-4 rounded-lg border border-separator bg-background p-5 text-[13px]">
    <h2 className="text-[14px] font-semibold">Infrastructure</h2>
    {data ? <dl className="grid grid-cols-2 gap-2">
      <dt className="text-muted">PostgreSQL</dt><dd>{data.version} · {data.latency} ms</dd>
      <dt className="text-muted">Private storage</dt><dd className="break-all">{data.bucket}</dd>
      <dt className="text-muted">Stored files</dt><dd>{(data.bytes/1048576).toFixed(2)} MB</dd>
      <dt className="text-muted">Device credentials</dt><dd>{data.saved ? "System keychain" : "Session only"}</dd>
    </dl> : <p role="status">{query.isError ? "Connection unavailable" : "Checking connection…"}</p>}
    <div className="flex flex-wrap gap-2">
      <Button variant="secondary" onClick={() => void query.refetch()}>Check connection</Button>
      <Button variant="secondary" onClick={() => void backup()}>Create backup</Button>
      <Button variant="secondary" disabled={!data?.saved} onClick={() => void recovery()}>Export recovery key</Button>
      <Button variant="secondary" onClick={() => {
        if (window.confirm("Remove this computer’s saved connection and sign out? Your remote data will be preserved.")) void disconnect();
      }}>Disconnect device</Button>
    </div>
    <p className="text-muted">Use the same Google account and both URLs on another computer. Anyone with your database credentials can read workspace records outside Verk.</p>
    {message && <p role="status" className="break-all">{message}</p>}
  </section>;
}

