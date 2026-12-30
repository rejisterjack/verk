import { IssuePlanning, type Planning } from "./IssuePlanning";
import { confirmIssue } from "../lib/issueCache";
import { useState, useEffect, useRef, useCallback } from "react";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { apiFetch, userMessage, VerkApiError, type Team, type Issue } from "../lib/api";
import { Dialog } from "./Dialog";
import { PRIORITIES, WORKFLOW_STATUSES, priorityLabel, statusLabel } from "./Icons";
import { Button } from "./UI";
import { useToast } from "./Toast";

type Fields = Planning & { description: string; priority: string; status: string };
type Content = { title: string; fields: Fields };
type Draft = Content & { id: string; revision: number };
type Template = { id: string; name: string; title: string; description: string; priority: string };
const control = "h-8 min-w-0 rounded-md border border-separator bg-field-background px-2 text-xs";
const empty = (status: string, priority = "MEDIUM", projectId?: string): Content => ({
  title: "",
  fields: { description: "", priority, status, projectId },
});

export function IssueComposer({
  team,
  status,
  priority,
  projectId,
  close,
}: {
  priority?: string;
  projectId?: string;
  team: Team;
  status: string;
  close: () => void;
}) {
  const base = "/api/teams/" + team.id;
  const client = useQueryClient();
  const { toast } = useToast();
  const [value, setValue] = useState<Content>(() => empty(status, priority, projectId));
  const [current, setCurrent] = useState<Draft | null>(null);
  const [templateName, setTemplateName] = useState("");
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);
  const lock = useRef(false);
  const edits = useRef(0);
  const draftKey = ["issue-drafts", team.id];
  const templates = useQuery({
    queryKey: ["issue-templates", team.id],
    queryFn: () => apiFetch<{ templates: Template[] }>(base + "/templates"),
  });
  const drafts = useQuery({
    queryKey: draftKey,
    queryFn: () => apiFetch<{ drafts: Draft[] }>(base + "/drafts"),
  });
  const template = useMutation({
    mutationFn: () =>
      apiFetch(base + "/templates", {
        method: "POST",
        body: JSON.stringify({ description: value.fields.description, priority: value.fields.priority, status: value.fields.status, title: value.title, name: templateName.trim() }),
      }),
    onSuccess: () => {
      setTemplateName("");
      void templates.refetch();
      toast({ title: "Team template saved", tone: "success" });
    },
  });
  function edit(changes: Partial<Fields>, title = value.title) {
    edits.current++;
    setValue({ title, fields: { ...value.fields, ...changes } });
    setDirty(true);
  }
  const changed = dirty && !!(current || value.title.trim() || value.fields.description.trim());
  const save = useCallback(
    async (snapshot: Content, existing: Draft | null) => {
      const { draft } = await apiFetch<{ draft: Draft }>(base + "/drafts", {
        method: "POST",
        ifMatchRevision: existing?.revision ?? 0,
        body: JSON.stringify({ ...snapshot, id: existing?.id }),
      });
      setCurrent(draft);
      void client.invalidateQueries({ queryKey: ["issue-drafts", team.id] });
      return draft;
    },
    [base, client, team.id],
  );
  useEffect(() => {
    if (!changed || busy || saving || error) return;
    const timer = window.setTimeout(() => {
      if (lock.current) return;
      lock.current = true;
      setSaving(true);
      const version = edits.current;
      save(value, current)
        .then(() => {
          if (edits.current === version) setDirty(false);
        })
        .catch(setError)
        .finally(() => {
          lock.current = false;
          setSaving(false);
        });
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [changed, value, current, busy, saving, error, save]);
  function select(draft: Draft | null, content: Content) {
    setCurrent(draft);
    setValue(content);
    setDirty(!draft && !!content.title);
    setError(null);
  }
  async function complete(action: "close" | "publish" | "delete" | "copy") {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError(null);
    try {
      if (action === "delete") {
        if (current)
          await apiFetch(base + "/drafts/" + encodeURIComponent(current.id), {
            method: "DELETE",
            ifMatchRevision: current.revision,
          });
        select(null, empty(status, priority, projectId));
        await drafts.refetch();
        return;
      }
      const draft =
        action === "copy" ? await save(value, null) : changed ? await save(value, current) : current;
      setDirty(false);
      if (action === "copy") return;
      if (action === "publish") {
        if (!draft) return;
        const { issue } = await apiFetch<{ issue: Issue }>(
          base + "/drafts/" + encodeURIComponent(draft.id) + "/publish",
          { method: "POST", ifMatchRevision: draft.revision },
        );
        confirmIssue(client, issue, true);
        void client.invalidateQueries({ queryKey: draftKey });
        toast({
          title: "Created " + issue.identifier,
          description: "Added to " + statusLabel(issue.status),
          tone: "success",
        });
      }
      close();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }
  const stale = error instanceof VerkApiError && [404, 409].includes(error.status);
  const pending = busy || saving;
  return (
    <Dialog
      title="New issue"
      onClose={() => {
        if (!pending && !stale) void complete("close");
      }}
    >
      <form
        className="space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (value.title.trim() && !stale) void complete("publish");
        }}
      >
        <div className="flex flex-wrap gap-2">
          <select
            aria-label="My drafts"
            className={control + " max-w-full flex-1"}
            disabled={pending || changed}
            value={current?.id ?? ""}
            onChange={(e) => {
              const draft = drafts.data?.drafts.find((d) => d.id === e.target.value);
              if (draft)
                select(draft, {
                  title: draft.title,
                  fields: { ...empty(status, priority).fields, ...draft.fields },
                });
              else select(null, empty(status, priority, projectId));
            }}
          >
            <option value="">New draft</option>
            {drafts.data?.drafts.map((d) => (
              <option key={d.id} value={d.id}>
                {d.title || "Untitled draft"}
              </option>
            ))}
          </select>
          <select
            aria-label="Issue template"
            className={control + " max-w-full flex-1"}
            disabled={pending || changed}
            value=""
            onChange={(e) => {
              const t = templates.data?.templates.find((t) => t.id === e.target.value);
              if (t)
                select(null, {
                  title: t.title,
                  fields: { projectId, priority: t.priority, description: t.description, status },
                });
            }}
          >
            <option value="">Use template</option>
            {templates.data?.templates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </div>
        {(templates.isError || drafts.isError) && (
          <p role="alert" className="text-xs text-danger">
            Couldn’t load drafts or templates.
          </p>
        )}
        <input
          data-initial-focus
          aria-label="New issue title"
          placeholder="New issue title…"
          value={value.title}
          disabled={busy}
          onChange={(e) => edit({}, e.target.value)}
          className="w-full rounded-md bg-background px-2 py-1 text-base font-semibold"
        />
        <textarea
          aria-label="New issue description"
          placeholder="Add a description…"
          value={value.fields.description}
          disabled={busy}
          onChange={(e) => edit({ description: e.target.value })}
          className="min-h-24 w-full rounded-md bg-background p-2 text-sm"
        />
        <IssuePlanning team={team} value={value.fields} disabled={busy} change={edit} />
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="New issue status"
            className={control}
            disabled={busy}
            value={value.fields.status}
            onChange={(e) => edit({ status: e.target.value })}
          >
            {WORKFLOW_STATUSES.map((s) => (
              <option key={s} value={s}>
                {statusLabel(s)}
              </option>
            ))}
          </select>
          <select
            aria-label="New issue priority"
            className={control}
            disabled={busy}
            value={value.fields.priority}
            onChange={(e) => edit({ priority: e.target.value })}
          >
            {PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {priorityLabel(p)}
              </option>
            ))}
          </select>
          <Button
            className="ml-auto"
            type="submit"
            variant="primary"
            loading={busy}
            disabled={!value.title.trim() || pending || stale}
          >
            Create
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-2 border-t border-separator pt-2">
          <span role="status" className="mr-auto text-xs text-muted">
            {error
              ? "Draft needs attention"
              : saving
                ? "Saving…"
                : changed
                  ? "Unsaved changes"
                  : current
                    ? "Draft saved"
                    : "Private draft"}
          </span>
          {current && !stale && (
            <Button
              disabled={pending}
              variant="ghost"
              onClick={() => {
                if (window.confirm("Delete this draft?")) void complete("delete");
              }}
            >
              Delete draft
            </Button>
          )}
          {!stale && (
            <Button disabled={pending} onClick={() => void complete("close")}>
              Save and close
            </Button>
          )}
        </div>
        {!!error && (
          <div className="space-y-2 text-xs" role="alert">
            <p>
              {stale
                ? "This draft changed in another window. Save your edits separately or discard them."
                : userMessage(error)}
            </p>
            <Button onClick={() => void complete("copy")}>Save a copy</Button>
            <Button onClick={close} variant="ghost">
              Discard local changes
            </Button>
          </div>
        )}
        <details>
          <summary className="cursor-pointer text-xs text-muted">Save as a team template</summary>
          <div className="mt-2 flex gap-2">
            <input
              aria-label="Template name"
              className={control + " flex-1"}
              placeholder="Template name"
              value={templateName}
              onChange={(e) => setTemplateName(e.target.value)}
            />
            <Button
              loading={template.isPending}
              disabled={!templateName.trim() || !value.title.trim()}
              onClick={() => template.mutate()}
            >
              Save template
            </Button>
          </div>
          {template.isError && <p role="alert">{userMessage(template.error)}</p>}
        </details>
      </form>
    </Dialog>
  );
}
