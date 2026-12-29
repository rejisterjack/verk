import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { apiFetch, invokeTauri, type Team } from "../lib/api";
import { Badge, Button, CopyButton } from "./UI";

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
type Data = { board: { revision: number; items: Task[] }; keyring: boolean };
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
async function read(update?: Data["board"]) {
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
    read()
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
  }, []);
  function select(item: Task) {
    if (busy || !discard()) return;
    setDraft(item);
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
    if (!data || busy || (remove && !window.confirm("Delete this device-only task?"))) return;
    setError("");
    setBusy(true);
    const other = items.filter((t) => t.id !== draft.id);
    const item = { ...draft, title: draft.title.trim(), product: draft.product.trim(), updatedAt: Date.now() };
    try {
      const next = await read({ revision: data.board.revision, items: remove ? other : [item, ...other] });
      setData(next);
      setDraft(next.board.items[0] ?? fresh());
      setFilter("");
      setSearch("");
      setDirty(false);
      setNotice(remove ? "Task removed" : "Saved on this device");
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
        <h1 className="mr-auto text-[20px] font-semibold">On this device</h1>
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
        Your tasks stay in this OS profile. No sign-in or network required. Connect a workspace for sync, team
        reviews and MCP. Copy saved tasks individually from MCP Hub.
      </p>
      {error && (
        <div role="alert" className="mb-3 rounded-lg bg-danger-soft p-3 text-danger-soft-foreground">
          {error}
          <Button
            disabled={busy}
            className="ml-2"
            onClick={async () => {
              if (!discard()) return;
              try {
                const next = await read();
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
      {data && (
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
                  {dirty ? "Unsaved edits" : data.keyring ? "OS keychain" : "Local key file"}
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
        </div>
      )}
    </div>
  );
}
