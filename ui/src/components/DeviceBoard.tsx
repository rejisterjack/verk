import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { apiFetch, invokeTauri, type Team } from "../lib/api";
import { Badge, Button, CopyButton } from "./UI";

import { NativeRuns } from "./NativeLaunch";
import { ModelField } from "./RunInspector";

type Checkout = { id: string; root: string; name: string; brief: string; codex: boolean };
type Task = {
  id: string;
  title: string;
  product: string;
  details: string;
  checks: string;
  decisions: string;
  status: "TODO" | "IN_PROGRESS" | "DONE";
  priority: string;
  updatedAt: number;
};
type Data = { board: { revision: number; items: Task[] }; legacy?: boolean };
const fresh = (product = ""): Task => ({
  id: crypto.randomUUID(),
  title: "",
  product,
  details: "",
  checks: "",
  decisions: "",
  status: "TODO",
  priority: "MEDIUM",
  updatedAt: 0,
});
const field =
  "mt-1 block w-full rounded-md border border-separator bg-field-background px-3 py-2 text-[13px] font-normal text-foreground";
const states = { TODO: "Todo", IN_PROGRESS: "In progress", DONE: "Done" };
function describe(item: Task) {
  return [
    item.details,
    item.decisions && "## Decisions\n" + item.decisions,
    item.checks && "## Acceptance checks\n" + item.checks,
  ]
    .filter(Boolean)
    .join("\n\n");
}
// A pre-login scratchpad belongs only to this document's JS realm.
let scratch: Data["board"] = { revision: 0, items: [] };
async function read(temporary: boolean, update?: Data["board"]): Promise<Data> {
  if (temporary) {
    if (update) scratch = {...update, revision: scratch.revision + 1};
    return {board:scratch};
  }
  const result = await invokeTauri<Data>("device_board", { update });
  if (!result) throw Error("Use the Verk desktop app for device work.");
  return result;
}
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
export function DeviceBoard({ onExit, team }: { onExit: () => void; team?: Team }) {
  const [data, setData] = useState<Data>();
  const [draft, setDraft] = useState<Task>(() => fresh());
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState("");
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const qc = useQueryClient();
  const [repo, setRepo] = useState<Checkout>();
  const [model, setModel] = useState("");
  const [history, setHistory] = useState(false);
  const [runError, setRunError] = useState("");
  async function launch(resumeId?: string) {
    if (!data || busy || dirty || !draft.updatedAt || draft.status === "DONE") return;
    setRunError("");
    setBusy(true);
    try {
      const id = await invokeTauri<string>("device_run", {
        issueId: draft.id,
        revision: data.board.revision,
        repoId: repo?.id,
        resumeId,
        model,
      });
      if (!id) throw Error("Desktop unavailable.");
      await qc.invalidateQueries({ queryKey: ["native-runs", "device"] });
    } catch (e) {
      setRunError(message(e));
    } finally {
      setBusy(false);
    }
  }
  async function choose() {
    setBusy(true);
    setRunError("");
    try {
      const picked = await invokeTauri<Checkout>("device_repository", {});
      if (!picked) throw Error("Choose a repository in the desktop app.");
      setRepo(picked);
      if (!draft.product) change({ product: picked.name.slice(0, 100) });
    } catch (e) {
      setRunError(message(e));
    } finally {
      setBusy(false);
    }
  }
  const items = data?.board.items ?? [];
  const products = [...new Set(items.map((t) => t.product))].sort();
  const rows = items.filter(
    (t) =>
      (!filter || t.product === filter) &&
      [t.title, t.product, t.decisions, t.details].join(" ").toLowerCase().includes(search.toLowerCase()),
  );
  const discard = () => !dirty || window.confirm("Discard unsaved task edits?");
  useEffect(() => {
    let live = true;
    read(!team)
      .then((snapshot) => {
        if (live) {
          setData(snapshot);
          setDraft(snapshot.board.items[0] ?? fresh());
        }
      })
      .catch((e) => {
        if (live) setError(message(e));
      });
    return () => {
      live = false;
    };
  }, [team]);
  function select(item: Task) {
    if (busy || !discard()) return;
    setDraft(item);
    setRunError("");
    setDirty(false);
    setNotice("");
    setError("");
  }
  function change(values: Partial<Task>) {
    setDirty(true);
    setDraft({ ...draft, ...values });
    setNotice("");
  }
  async function save(remove = false) {
    if (
      !data ||
      busy ||
      (remove && !window.confirm("Delete this device-only task? Local run history and worktrees will remain."))
    )
      return;
    setError("");
    setBusy(true);
    const other = items.filter((t) => t.id !== draft.id);
    const item = { ...draft, title: draft.title.trim(), product: draft.product.trim(), updatedAt: Date.now() };
    try {
      const next = await read(!team, { revision: data.board.revision, items: remove ? other : [item, ...other] });
      setData(next);
      setDraft(next.board.items[0] ?? fresh());
      setFilter("");
      setSearch("");
      setDirty(false);
      setNotice(remove ? "Task removed" : team ? "Saved on this device" : "Kept in this window until reload or quit");
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  async function send() {
    if (
      !team ||
      dirty ||
      !draft.updatedAt ||
      busy ||
      !window.confirm(
        `Copy the saved task and its decisions to ${team.name}? The original will stay on this device.`,
      )
    )
      return;
    setBusy(true);
    setNotice("");
    setError("");
    try {
      const answer = await apiFetch<{
        result?: { isError?: boolean; structuredContent?: { identifier: string } };
      }>(`/api/mcp/teams/${team.id}`, {
        method: "POST",
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: {
            name: "create_issue",
            arguments: {
              title: draft.title,
              description: describe(draft),
              status: draft.status,
              priority: draft.priority,
              idempotencyKey: "device-" + draft.id,
            },
          },
        }),
      });
      const id = answer.result?.structuredContent?.identifier;
      if (!id || answer.result?.isError)
        throw Error(
          "Could not copy. Check whether this task was already imported, or create a separate issue for later changes.",
        );
      await qc.invalidateQueries({ queryKey: ["today", team.id] });
      await qc.invalidateQueries({ queryKey: ["issues", team.id] });
      setNotice("Copied to " + team.name + " as " + id);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-6 text-[13px]">
      <header className="mb-4 flex flex-wrap items-center gap-3">
        <h1 className="mr-auto text-[20px] font-semibold">{team ? "On this device" : "Temporary tasks"}</h1>
        {data && team && (
          <Button disabled={busy} onClick={() => setHistory(!history)}>
            {history ? "Back to tasks" : "Run history"}
          </Button>
        )}
        <Button
          disabled={busy}
          onClick={() => {
            if (discard()) onExit();
          }}
        >
          {team ? "Back to MCP Hub" : "Connect a workspace"}
        </Button>
      </header>
      <p className="mb-5 leading-relaxed text-muted">
        {team ? "Tasks stay encrypted on this computer. Running Codex shares the selected task and relevant code with your provider after approval."
          : "These tasks live only in memory. Copy them before reloading or quitting. Sign in to use saved tasks and run agents."}
      </p>
      {data?.legacy && <section className="mb-4 space-y-2 rounded-lg border border-separator p-4">
        <p>Older encrypted tasks or run history were found. Import needs the original device key file. The originals stay untouched.</p>
        <Button disabled={busy || dirty} onClick={async () => {
          if (!window.confirm("Import tasks and local run history into this workspace’s encrypted device board? Select the old device key file, not your Google Drive recovery key.")) return;
          setBusy(true); setError("");
          try {
            const next = await invokeTauri<Data>("device_board", {importLegacy:true});
            if (next) {
              setData(next); setDraft(next.board.items[0] ?? fresh()); setNotice("Device data imported.");
              await qc.invalidateQueries({queryKey:["native-runs","device"]});
            }
          } catch (error) { setError(message(error)); } finally { setBusy(false); }
        }}>Import previous device data</Button>
      </section>}
      {team && data && scratch.items.length > 0 && <Button disabled={busy || dirty} onClick={async () => {
        if (!window.confirm("Save temporary tasks to this workspace’s encrypted device board?")) return;
        setBusy(true);
        try {
          const next = await read(false, { revision:data.board.revision, items:[...scratch.items,...data.board.items] });
          scratch = { revision:0, items:[] }; setData(next); setDraft(next.board.items[0]);
        } catch (error) { setError(message(error)); } finally { setBusy(false); }
      }}>Save temporary tasks on this device</Button>}
      {error && (
        <div role="alert" className="mb-3 rounded-lg bg-danger-soft p-3 text-danger-soft-foreground">
          {error}
          <Button
            disabled={busy}
            className="ml-2"
            onClick={async () => {
              if (!discard()) return;
              try {
                const next = await read(!team);
                setData(next);
                setDraft(next.board.items[0] ?? fresh());
                setDirty(false);
                setError("");
              } catch (e) {
                setError(message(e));
              }
            }}
          >
            Reload
          </Button>
        </div>
      )}
      {data && history && <NativeRuns />}
      {data && !history && (
        <div className="grid items-start gap-5 md:grid-cols-[minmax(220px,1fr)_2fr]">
          <section aria-label="Saved tasks" className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-medium">Tasks · {rows.length}</span>
              <Button disabled={busy} onClick={() => select(fresh(filter || draft.product))}>
                + New task
              </Button>
            </div>
            <input
              className={field}
              type="search"
              aria-label="Search device tasks"
              placeholder="Find a task or decision"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <select
              className={field}
              aria-label="Filter products"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            >
              <option value="">All products</option>
              {products.map((p) => (
                <option key={p}>{p}</option>
              ))}
            </select>
            {!rows.length && (
              <p className="p-2 text-muted">
                {items.length ? "No matching tasks." : "Save your first task to start a product."}
              </p>
            )}
            {rows.map((t) => (
              <button
                key={t.id}
                disabled={busy}
                onClick={() => select(t)}
                aria-pressed={t.id === draft.id}
                className="block w-full rounded-lg border border-separator p-3 text-left [overflow-wrap:anywhere] hover:bg-default aria-pressed:border-accent aria-pressed:bg-accent-soft aria-pressed:text-accent-soft-foreground"
              >
                <span className="block text-[12px]">
                  {t.product} · {states[t.status]}
                </span>
                <span className="font-semibold">{t.title}</span>
              </button>
            ))}
          </section>
          <div className="min-w-0 space-y-3">
            {team && <section className="space-y-2 rounded-xl border border-separator bg-surface p-4">
              <div className="flex flex-wrap items-center gap-2">
                <Button disabled={busy} onClick={() => void choose()}>
                  {repo ? "Change repository" : "Start from Git"}
                </Button>
                <span className="break-all text-muted">
                  {repo?.root ?? "Optional · choose a trusted checkout to detect tools and checks."}
                </span>
              </div>
              {repo && (
                <details>
                  <summary className="cursor-pointer">Preview repository guide</summary>
                  <pre className="max-h-60 overflow-auto whitespace-pre-wrap break-words p-2">{repo.brief}</pre>
                  <Button
                    size="sm"
                    disabled={busy || draft.details.includes(repo.brief)}
                    onClick={() =>
                      change({ details: [draft.details, repo.brief].filter(Boolean).join("\n\n") })
                    }
                  >
                    Add guide to requirements
                  </Button>
                </details>
              )}
              {repo && !repo.codex && (
                <p className="text-muted">
                  Install Codex CLI and sign in to run tasks directly. You can still copy the brief.
                </p>
              )}
            </section>}
            <form
              className="min-w-0 rounded-xl border border-separator bg-surface p-5"
              onSubmit={(e) => {
                e.preventDefault();
                void save();
              }}
            >
              <fieldset disabled={busy} className="min-w-0 space-y-3">
                <div className="flex flex-wrap justify-between gap-2">
                  <h2 className="text-[15px] font-semibold">{draft.updatedAt ? "Task details" : "New task"}</h2>
                  <Badge tone={dirty ? "warning" : "neutral"}>
                    {dirty ? "Unsaved edits" : team ? "Encrypted on this device" : "Memory only"}
                  </Badge>
                </div>
                <label className="block">
                  Product
                  <input
                    className={field}
                    value={draft.product}
                    placeholder="Your product"
                    maxLength={100}
                    required
                    list="product-names"
                    onChange={(e) => change({ product: e.target.value })}
                  />
                </label>
                <datalist id="product-names">
                  {products.map((p) => (
                    <option key={p} value={p} />
                  ))}
                </datalist>
                <label className="block">
                  Task title
                  <input
                    className={field}
                    value={draft.title}
                    required
                    maxLength={250}
                    onChange={(e) => change({ title: e.target.value })}
                  />
                </label>
                <div className="grid grid-cols-2 gap-3">
                  <label>
                    Status
                    <select
                      className={field}
                      value={draft.status}
                      onChange={(e) => change({ status: e.target.value as Task["status"] })}
                    >
                      {Object.entries(states).map(([v, l]) => (
                        <option key={v} value={v}>
                          {l}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Priority
                    <select
                      className={field}
                      value={draft.priority}
                      onChange={(e) => change({ priority: e.target.value })}
                    >
                      {["LOW", "MEDIUM", "HIGH", "URGENT"].map((p) => (
                        <option key={p} value={p}>
                          {p[0] + p.slice(1).toLowerCase()}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                {(
                  [
                    ["details", "Requirements"],
                    ["decisions", "Decisions"],
                    ["checks", "Acceptance checks"],
                  ] as const
                ).map(([key, label]) => (
                  <label key={key} className="block">
                    {label}
                    <textarea
                      className={field}
                      rows={key === "details" ? 4 : 2}
                      value={draft[key]}
                      onChange={(e) => change({ [key]: e.target.value })}
                    />
                  </label>
                ))}
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="primary"
                    loading={busy}
                    type="submit"
                    disabled={!dirty || !draft.title.trim() || !draft.product.trim()}
                  >
                    Save task
                  </Button>
                  {draft.title.trim() && (
                    <CopyButton
                      size="sm"
                      label="Copy brief"
                      value={draft.product + " · " + draft.title + "\n\n" + describe(draft)}
                    />
                  )}
                  {team && draft.updatedAt > 0 && (
                    <Button disabled={dirty} onClick={() => void send()}>
                      Copy to {team.name}
                    </Button>
                  )}
                  {!!items.length && (
                    <CopyButton
                      size="sm"
                      label="Copy all saved tasks"
                      value={items
                        .map((t) => t.product + " · " + t.title + " (" + states[t.status] + ")\n" + describe(t))
                        .join("\n\n---\n\n")}
                    />
                  )}
                  {!!draft.updatedAt && (
                    <Button className="ml-auto text-danger" onClick={() => void save(true)}>
                      Delete
                    </Button>
                  )}
                </div>
                {notice && (
                  <p role="status" className="text-success">
                    {notice}
                  </p>
                )}
              </fieldset>
            </form>
            {team && draft.updatedAt > 0 && (
              <>
                {draft.status !== "DONE" && (
                  <div className="flex flex-wrap items-center gap-2">
                    <ModelField value={model} change={setModel} />
                    <Button disabled={busy || dirty || repo?.codex === false} onClick={() => void launch()}>
                      Run on this device
                    </Button>
                    <span className="text-[12px] text-muted">
                      {dirty
                        ? "Save edits before running."
                        : "Local Codex CLI · new worktree · provider charges may apply"}
                    </span>
                  </div>
                )}
                <NativeRuns
                  key={draft.id}
                  deviceId={draft.id}
                  onResume={!dirty && !busy && draft.status !== "DONE" ? (id) => void launch(id) : undefined}
                />
              </>
            )}
            {runError && (
              <p role="alert" className="text-danger">
                {runError}
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
