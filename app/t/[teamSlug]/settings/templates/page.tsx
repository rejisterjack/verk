import { notFound, redirect } from "next/navigation";

import { EmptyState } from "@/components/empty-state";
import { SettingsHeader, SettingsPage } from "@/components/settings-page";
import {
  CreateTemplateForm,
  UpdateTemplateForm,
} from "@/components/templates-settings-forms";
import { SubmitButton as Button } from "@/components/submit-button";
import { listLabels } from "@/lib/services/labels";
import { requireTeamBySlug } from "@/lib/rbac";
import {
  createTemplate,
  deleteTemplate,
  listTemplates,
  updateTemplate,
} from "@/lib/services/surface";

export default async function TemplatesPage({
  params,
}: {
  params: Promise<{ teamSlug: string }>;
}) {
  const { teamSlug } = await params;
  let teamCtx;

  try {
    teamCtx = await requireTeamBySlug(teamSlug, "MEMBER");
  } catch {
    notFound();
  }
  const [templates, labels] = await Promise.all([
    listTemplates(teamCtx.team.id),
    listLabels(teamCtx.team.id),
  ]);
  const teamId = teamCtx.team.id;

  async function create(formData: FormData) {
    "use server";
    const actor = await requireTeamBySlug(teamSlug, "MEMBER");
    if (actor.team.id !== teamId) notFound();
    await createTemplate(teamId, {
      name: String(formData.get("name") ?? ""),
      title: String(formData.get("title") ?? ""),
      description: String(formData.get("description") ?? ""),
      priority: String(formData.get("priority") ?? "NONE"),
      estimate: String(formData.get("estimate") ?? "NONE"),
      labelIds: formData.getAll("labelIds").map(String),
    });
    redirect(`/t/${teamSlug}/settings/templates`);
  }

  return (
    <SettingsPage className="space-y-4" width="md">
      <SettingsHeader
        description="Apply these from the new-issue form"
        title="Templates"
      />
      <div className="rounded-xl border border-separator bg-overlay p-5 shadow-sm">
        <CreateTemplateForm
          action={create}
          estimateScale={teamCtx.team.estimateScale}
          labels={labels}
        />
      </div>
      {templates.length === 0 ? (
        <EmptyState
          description="Create a template to speed up new issues."
          title="No templates yet"
        />
      ) : (
        <ul className="space-y-3 text-sm">
          {templates.map((template) => (
            <li
              key={template.id}
              className="rounded-xl border border-separator bg-overlay p-5 shadow-sm"
            >
              <UpdateTemplateForm
                action={async (formData) => {
                  "use server";
                  const actor = await requireTeamBySlug(teamSlug, "MEMBER");
                  if (actor.team.id !== teamId) notFound();
                  await updateTemplate(teamId, template.id, {
                    name: String(formData.get("name") ?? ""),
                    title: String(formData.get("title") ?? ""),
                    description: String(formData.get("description") ?? ""),
                    priority: String(formData.get("priority") ?? "NONE"),
                    estimate: String(formData.get("estimate") ?? "NONE"),
                    labelIds: formData.getAll("labelIds").map(String),
                  });
                  redirect(`/t/${teamSlug}/settings/templates`);
                }}
                estimateScale={teamCtx.team.estimateScale}
                labels={labels}
                template={template}
              />
              <form
                action={async () => {
                  "use server";
                  const actor = await requireTeamBySlug(teamSlug, "MEMBER");
                  if (actor.team.id !== teamId) notFound();
                  await deleteTemplate(teamId, template.id);
                  redirect(`/t/${teamSlug}/settings/templates`);
                }}
                className="mt-2"
              >
                <Button size="sm" type="submit" variant="danger">
                  Delete
                </Button>
              </form>
            </li>
          ))}
        </ul>
      )}
    </SettingsPage>
  );
}
