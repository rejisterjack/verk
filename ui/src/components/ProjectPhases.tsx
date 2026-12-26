import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, type Team } from "../lib/api";
import { useReportError, useToast } from "./Toast";
import { Button, LoadError } from "./UI";

type Step = { name: string; goal: string };
type Template = { id: string; name: string; description: string; phases: Step[] };
const field =
  "block mt-1 w-full rounded-md border border-separator bg-field-background px-2 py-1.5 text-[12px] text-foreground focus:border-accent";

export function ProjectPhases({ team, projectId }: { team: Team; projectId: string }) {
  const client = useQueryClient();
  const { toast } = useToast();
  const reportError = useReportError();
  const [selection, setSelection] = useState("");
  const [draft, setDraft] = useState<Template | null>(null);
  const admin = ["OWNER", "ADMIN"].includes(team.role);
  const root = `/api/teams/${team.id}/projects/${projectId}/phases`;
  const library = `/api/workspaces/${team.workspaceId}/phase-templates`;
  const phases = useQuery({
    queryKey: ["project-phases", root],
    queryFn: () => apiFetch<{ phases: (Step & { id: string; status: string })[] }>(root),
  });
  const templates = useQuery({
    queryKey: ["phase-templates", library],
    queryFn: () => apiFetch<{ templates: Template[] }>(library),
  });
  const current = templates.data?.templates.find((t) => t.id === selection);
  const save = useMutation({
    mutationFn: async ({ id, name, description, phases }: Template) => {
      const result = await apiFetch<{ template: Template }>(id ? `${library}/${id}` : library, {
        method: id ? "PATCH" : "POST",
        body: JSON.stringify({ name, description, phases }),
      });
      return result.template;
    },
    onError: reportError,
    onSuccess: async (template) => {
      await templates.refetch();
      setSelection(template.id);
      setDraft(null);
      toast({ title: "Phase template saved", tone: "success" });
    },
  });
  const action = useMutation({
    mutationFn: async ({ kind, id }: { kind: "apply" | "delete"; id: string }) => {
      if (kind === "delete") await apiFetch(`${library}/${id}`, { method: "DELETE" });
      else
        await apiFetch(root + "/from-template", {
          method: "POST",
          body: JSON.stringify({ templateId: id }),
        });
    },
    onError: reportError,
    onSuccess: async (_, { kind }) => {
      setSelection("");
      if (kind === "apply") await client.invalidateQueries({ queryKey: ["project-phases", root] });
      else await templates.refetch();
      toast({
        title: kind === "apply" ? "Phases added to project" : "Template deleted",
        tone: "success",
      });
    },
  });
  function change(index: number, values: Partial<Step>) {
    if (draft)
      setDraft({
        ...draft,
        phases: draft.phases.map((step, i) => (i === index ? { ...step, ...values } : step)),
      });
  }
  return (
    <section className="space-y-3 text-[12px]">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted">
          Project phases
        </h3>
        {admin && !draft && (
          <Button
            size="sm"
            disabled={action.isPending}
            onClick={() =>
              setDraft({ id: "", name: "", description: "", phases: [{ name: "", goal: "" }] })
            }
          >
            New template
          </Button>
        )}
      </div>
      {phases.isError && <LoadError query={phases} />}
      {phases.data?.phases.length === 0 && <p className="text-muted">No phases yet.</p>}
      <ol className="space-y-2">
        {phases.data?.phases.map((phase, index) => (
          <li key={phase.id} className="rounded-lg border border-separator bg-overlay px-3 py-2">
            <div className="flex items-center justify-between gap-2">
              <span className="min-w-0 break-words font-medium">
                <span className="mr-2 text-muted">{index + 1}</span>
                {phase.name}
              </span>
              <span className="text-[11px] lowercase text-muted">{phase.status}</span>
            </div>
            {phase.goal && <p className="mt-1 break-words text-muted">{phase.goal}</p>}
          </li>
        ))}
      </ol>
      {templates.isError && <LoadError query={templates} />}
      {draft ? (
        <form
          className="space-y-3 rounded-lg border border-separator bg-overlay p-3"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate(draft);
          }}
        >
          <fieldset disabled={save.isPending} className="space-y-3">
            <label className="block">
              Template name
              <input
                required
                maxLength={200}
                className={field}
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              />
            </label>
            <label className="block">
              Description
              <input
                className={field}
                value={draft.description}
                onChange={(e) => setDraft({ ...draft, description: e.target.value })}
              />
            </label>
            {draft.phases.map((step, index) => (
              <div key={index} className="space-y-2 border-t border-separator pt-2">
                <label className="block">
                  Phase {index + 1} name
                  <input
                    className={field}
                    required
                    maxLength={200}
                    value={step.name}
                    onChange={(e) => change(index, { name: e.target.value })}
                  />
                </label>
                <label className="block">
                  Phase {index + 1} goal
                  <textarea
                    rows={2}
                    maxLength={10000}
                    className={field}
                    value={step.goal}
                    onChange={(e) => change(index, { goal: e.target.value })}
                  />
                </label>
                {draft.phases.length > 1 && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      setDraft({ ...draft, phases: draft.phases.filter((_, i) => i !== index) })
                    }
                  >
                    Remove phase {index + 1}
                  </Button>
                )}
              </div>
            ))}
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                disabled={draft.phases.length >= 50}
                onClick={() =>
                  setDraft({ ...draft, phases: [...draft.phases, { name: "", goal: "" }] })
                }
              >
                Add phase
              </Button>
              <Button
                type="submit"
                size="sm"
                variant="primary"
                loading={save.isPending}
                disabled={!draft.name.trim() || draft.phases.some((step) => !step.name.trim())}
              >
                Save template
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setDraft(null)}>
                Cancel
              </Button>
            </div>
          </fieldset>
        </form>
      ) : (
        Boolean(templates.data?.templates.length) &&
        team.role !== "GUEST" && (
          <>
            <label className="block">
              Phase template
              <select
                className={field}
                disabled={action.isPending}
                value={selection}
                onChange={(e) => setSelection(e.target.value)}
              >
                <option value="">Choose a template</option>
                {templates.data?.templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
            {current && (
              <>
                {current.description && <p className="break-words">{current.description}</p>}
                <p className="break-words text-muted">
                  {current.phases.map((step) => step.name).join(" → ")}
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={action.isPending}
                    onClick={() => action.mutate({ kind: "apply", id: current.id })}
                  >
                    Append phases
                  </Button>
                  {admin && (
                    <>
                      <Button
                        size="sm"
                        disabled={action.isPending}
                        onClick={() => setDraft(current)}
                      >
                        Edit template
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={action.isPending}
                        onClick={() => {
                          if (
                            window.confirm(
                              "Delete this template? Existing project phases will be kept.",
                            )
                          )
                            action.mutate({ kind: "delete", id: current.id });
                        }}
                      >
                        Delete template
                      </Button>
                    </>
                  )}
                </div>
              </>
            )}
          </>
        )
      )}
    </section>
  );
}
