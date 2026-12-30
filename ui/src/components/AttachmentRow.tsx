import { useState } from "react";
import { invokeTauri } from "../lib/api";
import { Button } from "./UI";

export type Attachment = { id: string; name: string; url: string; size: number; contentType: string };

function encode(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.readAsDataURL(blob);
  });
}

async function readAttachment(file: Attachment, team: string, issue: string) {
  const base = "/api/files/teams/" + team + "/";
  const scoped = base + "issues/" + issue + "/";
  const path = file.url;
  const name = path.slice(path.startsWith(scoped) ? scoped.length : base.length);
  if (!path.startsWith(base) || !name || /[\\/%?#]/.test(name) || name === "." || name === ".." ||
    file.size > 25 * 1024 * 1024) throw new Error();
  const response = await fetch(path, { credentials: "same-origin", mode: "same-origin", redirect: "error", cache: "no-store" });
  if (!response.ok) throw new Error();
  const blob = await response.blob();
  if (blob.size !== file.size) throw new Error();
  return blob;
}

export function AttachmentRow({ file, team, issue }: { file: Attachment; team: string; issue: string }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  const image = ["image/png", "image/jpeg", "image/gif", "image/webp"].includes(file.contentType);
  const readable = image || (file.size <= 1024 * 1024 && (file.contentType.startsWith("text/") || /\.(txt|md|json|csv|log)$/i.test(file.name)));
  async function open(save: boolean) {
    if (busy) return;
    if (!save && preview !== null) { setPreview(null); return; }
    setBusy(true);
    setFailed(false);
    setMessage("Retrieving attachment…");
    let retrieved = false;
    try {
      const blob = await readAttachment(file, team, issue);
      retrieved = true;
      if (!save) {
        setPreview(image ? "data:" + file.contentType + ";base64," + await encode(blob) : await blob.text());
        setMessage("");
      } else if ("__TAURI_INTERNALS__" in window) {
        setMessage("Choose a new filename…");
        const saved = await invokeTauri<boolean>("save_attachment", { name: file.name, data: await encode(blob) });
        if (saved === null) throw new Error();
        setMessage(saved ? "Attachment saved." : "Save cancelled.");
      } else {
        const link = document.createElement("a");
        link.href = URL.createObjectURL(blob);
        link.download = file.name;
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
        setMessage("Download started.");
      }
    } catch {
      setFailed(true);
      setMessage(retrieved && save ? "Couldn’t save. Choose a new filename in a writable folder." : "Couldn’t retrieve this file. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }
  return <div className="space-y-2 rounded-lg border border-separator bg-overlay p-2 text-xs">
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" className="min-w-0 flex-1 truncate text-left font-medium text-accent hover:underline"
        disabled={busy} title={file.name} onClick={() => void open(!readable)}>{file.name}</button>
      <span className="text-muted">{(file.size / 1024).toFixed(1)} KB</span>
      {readable && <Button size="xs" disabled={busy} onClick={() => void open(false)}>{preview !== null ? "Hide" : "Preview"}</Button>}
      <Button size="xs" disabled={busy} onClick={() => void open(true)}>Save as…</Button>
    </div>
    {message && <p role={failed ? "alert" : "status"} className={failed ? "text-danger" : "text-muted"}>{message}</p>}
    {preview !== null && (image ? <img alt={file.name} src={preview} className="max-h-80 max-w-full object-contain"
      onError={() => { setPreview(null); setFailed(true); setMessage("Preview unavailable. Use Save as…"); }} /> :
      <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-words">{preview || "Empty file"}</pre>)}
  </div>;
}
