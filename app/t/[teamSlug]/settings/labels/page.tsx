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
import { administersWorkspace } from "@/lib/services/effective-access";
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
  const canManage = ["ADMIN", "OWNER"].includes(teamCtx.membership.role);
  // A shared label is the workspace's: only its admins may create, move or rewrite one.
  const canManageWorkspace = canManage
    ? await administersWorkspace(teamId, teamCtx.user.id!)
    : false;
  const labels = (
    await labelsService.listLabels(teamId, {
      groups: true,
      includeRetired: true,
    })
  ).sort((a, b) => {
    const group = (a.group ?? "").localeCompare(b.group ?? "");

    if (group !== 0) return group;

    return a.name.localeCompare(b.name);
  });

  const labelsPath = `/t/${teamSlug}/settings/labels`;

  async function retire(formData: FormData) {
    "use server";
    const actor = await requireTeamBySlug(teamSlug, "ADMIN");
    if (actor.team.id !== teamId) notFound();
    await labelsService.setLabelRetired(
      teamId,
      String(formData.get("id")),
      formData.get("retire") === "true",
      actor.user.id,
      actor.membership.role,
    );
    revalidatePath(labelsPath);
  }

  async function rename(formData: FormData) {
    "use server";
    try {
      const actor = await requireTeamBySlug(teamSlug, "ADMIN");
      if (actor.team.id !== teamId) notFound();
      const group = String(formData.get("group") ?? "").trim();
      const color = String(formData.get("color") ?? "").trim();

      await labelsService.updateLabel(
        teamId,
        String(formData.get("id")),
        {
          name: String(formData.get("name") ?? ""),
          group: group || null,
          // A colour picked in the form is always `#rrggbb`; anything else is ignored.
          ...(/^#[0-9a-fA-F]{6}$/.test(color) ? { color } : {}),
        },
        { userId: actor.user.id },
      );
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
    const actor = await requireTeamBySlug(teamSlug, "ADMIN");
    if (actor.team.id !== teamId) notFound();
    await labelsService.deleteLabel(teamId, String(formData.get("id")), {
      userId: actor.user.id,
    });
    revalidatePath(labelsPath);
    redirect(labelsPath);
  }

  async function create(formData: FormData) {
    "use server";
    try {
      const actor = await requireTeamBySlug(teamSlug, "MEMBER");
      if (actor.team.id !== teamId) notFound();
      await labelsService.createLabel(
        teamId,
        {
          isGroup: formData.has("isGroup"),
          name: String(formData.get("name") ?? ""),
          color: String(formData.get("color") || "") || undefined,
          group: String(formData.get("group") ?? "") || undefined,
          ...(formData.get("scope") === "workspace"
            ? { scope: "workspace" as const }
            : {}),
        },
        { userId: actor.user.id },
      );
      revalidatePath(labelsPath);
      redirect(labelsPath);
    } catch (error) {
      return formFailure(error);
    }
  }

  async function move(formData: FormData) {
    "use server";
    try {
      const actor = await requireTeamBySlug(teamSlug, "ADMIN");
      if (actor.team.id !== teamId) notFound();
      await labelsService.moveLabel(
        teamId,
        String(formData.get("id")),
        formData.get("scope") === "workspace"
          ? { scope: "workspace" }
          : { scope: "team", teamId },
        { userId: actor.user.id, role: actor.membership.role },
      );
      revalidatePath(labelsPath);
      redirect(labelsPath);
    } catch (error) {
      return formFailure(error);
    }
  }

  return (
    <SettingsPage width="md">
      <SettingsHeader
        description="Labels for filtering, shared across this team or the whole workspace"
        title="Labels"
      />
      <div className="mb-5 rounded-xl border border-separator bg-overlay p-4 shadow-sm">
        <CreateLabelForm action={create} canShare={canManageWorkspace} />
      </div>
      {labels.length === 0 ? (
        <EmptyState
          description="Create labels above to organize, categorize, and filter issues."
          title="No labels yet"
        />
      ) : (
        <ul className="divide-y divide-separator rounded-xl border border-separator bg-overlay shadow-sm">
          {labels.map((l) => {
            const shared = l.teamId === null;

            return (
              <li
                key={l.id}
                className="flex flex-wrap items-center gap-3 px-4 py-2 text-sm"
              >
                <span
                  className="size-3 rounded-full"
                  style={{ background: l.color }}
                />
                {l.isGroup && <span className="text-xs text-muted">Group</span>}
                {shared && <span className="text-xs text-muted">Workspace</span>}
                {l.retiredAt && (
                  <span className="text-xs text-muted">Retired</span>
                )}
                {canManage && (shared || l.teamId === teamId) && !l.retiredAt ? (
                  <RenameLabelForm
                    action={rename}
                    color={l.color}
                    group={l.group}
                    id={l.id}
                    name={l.name}
                  />
                ) : (
                  <span className="flex-1">
                    {l.group ? l.group + " / " : ""}
                    {l.name}
                  </span>
                )}
                {(shared ? canManage : canManageWorkspace) && !l.retiredAt && (
                  <form
                    action={async (formData) => {
                      "use server";
                      await move(formData);
                    }}
                  >
                    <input name="id" type="hidden" value={l.id} />
                    <input
                      name="scope"
                      type="hidden"
                      value={shared ? "team" : "workspace"}
                    />
                    <Button size="sm" type="submit" variant="ghost">
                      {shared ? "Move to this team" : "Share with workspace"}
                    </Button>
                  </form>
                )}
                {canManage && (
                  <form action={retire}>
                    <input name="id" type="hidden" value={l.id} />
                    <input
                      name="retire"
                      type="hidden"
                      value={String(!l.retiredAt)}
                    />
                    <Button size="sm" type="submit" variant="ghost">
                      {l.retiredAt ? "Restore" : "Retire"}
                      {l.isGroup ? " group" : ""}
                    </Button>
                  </form>
                )}
                {canManage && !l.isGroup && (
                  <form action={remove}>
                    <input name="id" type="hidden" value={l.id} />
                    <Button size="sm" type="submit" variant="danger">
                      Delete
                    </Button>
                  </form>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </SettingsPage>
  );
}
