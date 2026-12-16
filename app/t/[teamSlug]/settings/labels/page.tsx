import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";

import { EmptyState } from "@/components/empty-state";
import {
  CreateLabelForm,
  RenameLabelForm,
} from "@/components/labels-settings-forms";
import { SettingsHeader, SettingsPage } from "@/components/settings-page";
import { SubmitButton as Button } from "@/components/submit-button";
import { formFailure } from "@/lib/form-failure";
import { requireTeamBySlug } from "@/lib/rbac";
import * as labelsService from "@/lib/services/labels";

export default async function LabelsSettingsPage({
  params,
}: {
  params: Promise<{ teamSlug: string }>;
}) {
  const { teamSlug } = await params;
  let teamCtx;

  try {
    teamCtx = await requireTeamBySlug(teamSlug);
  } catch {
    notFound();
  }

  const teamId = teamCtx.team.id;
  const labels = (await labelsService.listLabels(teamId)).sort((a, b) => {
    const group = (a.group ?? "").localeCompare(b.group ?? "");

    if (group !== 0) return group;

    return a.name.localeCompare(b.name);
  });

  const labelsPath = `/t/${teamSlug}/settings/labels`;

  async function rename(formData: FormData) {
    "use server";
    try {
      const group = String(formData.get("group") ?? "").trim();
      const color = String(formData.get("color") ?? "").trim();

      await labelsService.updateLabel(teamId, String(formData.get("id")), {
        name: String(formData.get("name") ?? ""),
        group: group || null,
        // A colour picked in the form is always `#rrggbb`; anything else is ignored.
        ...(/^#[0-9a-fA-F]{6}$/.test(color) ? { color } : {}),
      });
      revalidatePath(labelsPath);
      redirect(labelsPath);
    } catch (error) {
      // Returned, not thrown: a thrown action error is masked in production,
      // and "Name can't be empty" should reach the form that caused it.
      return formFailure(error);
    }
  }

  async function remove(formData: FormData) {
    "use server";
    await labelsService.deleteLabel(teamId, String(formData.get("id")));
    revalidatePath(labelsPath);
    redirect(labelsPath);
  }

  async function create(formData: FormData) {
    "use server";
    try {
      await labelsService.createLabel(teamId, {
        name: String(formData.get("name") ?? ""),
        color: String(formData.get("color") ?? "#0f766e"),
        group: String(formData.get("group") ?? "") || undefined,
      });
      revalidatePath(labelsPath);
      redirect(labelsPath);
    } catch (error) {
      return formFailure(error);
    }
  }

  return (
    <SettingsPage width="md">
      <SettingsHeader
        description="Team-scoped labels for filtering"
        title="Labels"
      />
      <div className="mb-5 rounded-xl border border-separator bg-overlay p-4 shadow-sm">
        <CreateLabelForm action={create} />
      </div>
      {labels.length === 0 ? (
        <EmptyState
          description="Create labels above to organize, categorize, and filter issues."
          title="No labels yet"
        />
      ) : (
        <ul className="divide-y divide-separator rounded-xl border border-separator bg-overlay shadow-sm">
          {labels.map((l) => (
            <li
              key={l.id}
              className="flex items-center gap-3 px-4 py-2 text-sm"
            >
              <span
                className="size-3 rounded-full"
                style={{ background: l.color }}
              />
              <RenameLabelForm
                action={rename}
                color={l.color}
                group={l.group}
                id={l.id}
                name={l.name}
              />
              <form action={remove}>
                <input name="id" type="hidden" value={l.id} />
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
