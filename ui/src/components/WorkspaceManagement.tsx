import { useContext, useEffect, useRef, useState } from "react";
import { disconnect, openGoogle, setup, WorkspaceOperation } from "./CloudGate";
import { Button } from "./UI";

type Action = "reset" | "delete";
type Verification = { id: string; action: Action; attempt: string; verified: boolean };

export function WorkspaceManagement({ id }: { id?: string }) {
  const [action, setAction] = useState<Action>();
  const [owner, setOwner] = useState<Verification>();
  const [text, setText] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const pendingSubmission = useRef<AbortController | null>(null);
  useEffect(() => () => pendingSubmission.current?.abort(), [id]);
  const changeWorkspace = useContext(WorkspaceOperation);
  const phrase = action && id ? action.toUpperCase() + " " + id : "";
  const verified = owner?.verified && owner.id === id && owner.action === action;

  function cancel() {
    if (owner) void setup("profile", {action:"cancel", attempt:owner.attempt}).catch(() => {});
    setOwner(undefined); setAction(undefined); setText(""); setMessage("");
  }

  async function leave(next: "create" | "choose") {
    const intent = next === "create" ? "create a new workspace" : "choose a workspace";
    if (!window.confirm("Sign out and stop active runs on this computer? Save your edits first. Verk will reopen so you can " + intent + ".")) return;
    setBusy(true);
    try { await disconnect(next); }
    catch { setBusy(false); setMessage("Couldn’t switch workspaces. Sign out and try again."); }
  }

  async function verify() {
    if (!action || !id) return;
    setBusy(true); setMessage(""); setText("");
    try {
      const attempt = await openGoogle(action);
      if (!attempt) throw new Error();
      setOwner({id, action, attempt, verified:false});
    } catch { setMessage("Couldn’t start verification. Try again."); }
    finally { setBusy(false); }
  }

  useEffect(() => {
    if (!owner || busy) return;
    let stopped = false;
    let timer: number;
    const expires = Date.now() + 600_000;
    const poll = async () => {
      try {
        const result = await setup("verify-owner", { attempt: owner.attempt, action: owner.action });
        if (stopped) return;
        if (result.ownerMismatch) {
          setMessage("That account doesn’t own this workspace. Try again with the owner’s Google account.");
          setOwner(undefined);
          return;
        }
        if (result.failed || Date.now() >= expires) throw new Error();
        if (owner.verified && !result.verified) throw new Error();
        if (result.verified && !owner.verified) setOwner({...owner, verified:true});
        else timer = window.setTimeout(poll, owner.verified ? 15000 : 1200);
      } catch {
        if (!stopped) {
          setMessage("Verification failed or expired. Try again.");
          setOwner(undefined);
        }
      }
    };
    if (owner.verified) timer = window.setTimeout(poll, 15000);
    else void poll();
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [owner, busy]);

  // A later sign-in can replace this attempt in another window. Never
  // authorize from a cached result, even while the confirmation is visible.
  async function submit() {
    if (!verified || !owner || !phrase || text !== phrase) return;
    if (busy || pendingSubmission.current) return;
    const submission = new AbortController();
    pendingSubmission.current = submission;
    setBusy(true);
    try {
      const result = await setup("verify-owner", {
        attempt: owner.attempt, action: owner.action,
      }, submission.signal);
      if (submission.signal.aborted) return;
      if (!result.verified) throw new Error();
      changeWorkspace({action:owner.action, attempt:owner.attempt, confirmation:text});
    } catch {
      if (submission.signal.aborted) return;
      setOwner(undefined);
      setText("");
      setMessage("Verification failed or expired. Try again.");
    } finally {
      pendingSubmission.current = null;
      setBusy(false);
    }
  }

  return <section className="space-y-3 rounded-lg border border-separator bg-background p-5 text-[13px]" id="workspaces">
    <h2 className="text-[14px] font-semibold">Manage workspaces</h2>
    <p className="text-muted">Switching or creating a workspace signs you out on this computer. Your current workspace stays intact.</p>
    <div className="flex flex-wrap gap-2">
      <Button disabled={busy || !!action} onClick={() => void leave("choose")}>Switch workspace…</Button>
      <Button disabled={busy || !!action} onClick={() => void leave("create")}>Create a new workspace…</Button>
    </div>
    {id && !action && <details className="border-t border-separator pt-3">
      <summary className="cursor-pointer text-danger">Reset or delete this workspace</summary>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button disabled={busy} onClick={() => { setAction("reset"); setMessage(""); }}>Reset workspace</Button>
        <Button disabled={busy} variant="danger" onClick={() => { setAction("delete"); setMessage(""); }}>Delete workspace</Button>
      </div>
    </details>}
    {action && id && <div className="space-y-3 border-t border-separator pt-3 leading-relaxed">
      <h3 className="font-semibold text-danger">{action === "reset" ? "Reset this workspace" : "Permanently delete this workspace"}</h3>
      <p>This clears every team, project, issue, document, integration and tracked file in this installation for everyone. All sessions end.</p>
      <p>{action === "reset" ? "Keep your owner account and connections. Sign in again to create your first team."
        : "Remove the installation and its saved connection. The database and bucket remain available for a new workspace."}</p>
      <p className="text-muted">Verk will create and verify an encrypted local backup first. Export your recovery key separately before continuing. Backups, recovery keys, device tasks and provider file versions are retained.</p>
      <p>Save open edits and finish active runs. Keep Verk open until it restarts.</p>
      {!owner && <Button disabled={busy} onClick={() => void verify()}>Verify owner with Google</Button>}
      {owner && !verified && <p role="status">Confirm the owner account in your browser.</p>}
      {verified && <label className="block">Type <strong className="break-all font-mono select-all">{phrase}</strong> to confirm
        <input className="mt-1 block w-full rounded-md border border-separator bg-field-background px-3 py-2 font-mono"
          disabled={busy} autoComplete="off" spellCheck={false} value={text} onChange={e => setText(e.target.value)} />
      </label>}
        <div className="flex flex-wrap gap-2">
          <Button disabled={busy} onClick={cancel}>Cancel</Button>
          {verified && <Button variant="danger" disabled={busy || text !== phrase} onClick={() => void submit()}>
            {action === "reset" ? "Back up and reset" : "Back up and permanently delete"}
          </Button>}
        </div>
    </div>}
    {message && <p role="status" className="break-words">{message}</p>}
  </section>;
}
