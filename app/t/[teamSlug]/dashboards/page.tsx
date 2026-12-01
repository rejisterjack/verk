import { revalidatePath } from "next/cache";
import { notFound } from "next/navigation";

import {
  Checkbox,
  Input,
  Label,
  TextField,
} from "@/components/ui/form-controls";
import { ViewToolbar } from "@/components/page-header";
import { SubmitButton as Button } from "@/components/submit-button";
import { SelectField } from "@/components/ui/select-field";
import { requireTeamBySlug } from "@/lib/rbac";
import {
  addWidget,
  createDashboard,
  deleteDashboard,
  listDashboards,
} from "@/lib/services/dashboards";

export default async function DashboardsPage({
  params,
}: {
  params: Promise<{ teamSlug: string }>;
}) {
  const { teamSlug } = await params;
  let teamCtx;

  try {
    teamCtx = await requireTeamBySlug(teamSlug, "GUEST");
  } catch {
    notFound();
  }

  const dashboards = await listDashboards(teamCtx.team.id, teamCtx.user.id);
  const canEdit = teamCtx.membership.role !== "GUEST";

  async function create(formData: FormData) {
    "use server";
    const ctx = await requireTeamBySlug(teamSlug, "MEMBER");

    await createDashboard(
      ctx.team.id,
      ctx.user.id,
      String(formData.get("name") ?? "Dashboard"),
      formData.get("shared") === "on",
      ctx.membership.role,
    );
    revalidatePath(`/t/${teamSlug}/dashboards`);
  }

  async function remove(formData: FormData) {
    "use server";
    const ctx = await requireTeamBySlug(teamSlug, "MEMBER");

    await deleteDashboard(
      ctx.team.id,
      String(formData.get("dashboardId") ?? ""),
      ctx.membership.role,
    );
    revalidatePath(`/t/${teamSlug}/dashboards`);
  }

  async function widget(formData: FormData) {
    "use server";
    const ctx = await requireTeamBySlug(teamSlug, "MEMBER");

    await addWidget(
      ctx.team.id,
      String(formData.get("dashboardId") ?? ""),
      {
        kind: String(formData.get("kind") ?? "markdown"),
        title: String(formData.get("title") ?? ""),
        body: String(formData.get("body") ?? ""),
      },
      ctx.membership.role,
    );
    revalidatePath(`/t/${teamSlug}/dashboards`);
  }

  return (
    <div className="flex min-h-full flex-col">
      <ViewToolbar
        description="Shared dashboards follow the same private-or-shared rule as saved insights."
        title="Dashboards"
      />
      {canEdit ? (
        <form
          action={create}
          className="flex flex-wrap items-center gap-2 border-b border-separator px-4 py-3 text-sm"
        >
          <TextField isRequired className="w-56" name="name">
            <Label className="sr-only">Name</Label>
            <Input
              className="!h-8 !min-h-8 !px-2.5 !py-0 !text-[13px] leading-none"
              placeholder="Name"
            />
          </TextField>
          <Checkbox defaultSelected name="shared" value="on">
            <Checkbox.Content>
              <Checkbox.Control>
                <Checkbox.Indicator />
              </Checkbox.Control>
              <Label className="text-[12px]">Shared</Label>
            </Checkbox.Content>
          </Checkbox>
          <Button type="submit">Create</Button>
        </form>
      ) : null}
      <div className="space-y-6 px-4 py-3">
        {dashboards.map((dashboard) => (
          <section
            key={dashboard.id}
            className="rounded-lg border border-separator p-3"
          >
            <div className="flex items-center justify-between gap-3">
              <h2 className="font-medium">
                {dashboard.name}{" "}
                <span className="text-[12px] text-muted">
                  {dashboard.shared ? "Shared" : "Private"}
                </span>
              </h2>
              {canEdit ? (
                <form action={remove}>
                  <input
                    name="dashboardId"
                    type="hidden"
                    value={dashboard.id}
                  />
                  <Button size="sm" type="submit" variant="ghost">
                    Delete
                  </Button>
                </form>
              ) : null}
            </div>
            <ul className="mt-2 space-y-2 text-sm">
              {dashboard.widgets.map((widgetRow) => (
                <li key={widgetRow.id}>
                  <span className="text-muted">{widgetRow.kind}</span>{" "}
                  {widgetRow.title || widgetRow.body}
                </li>
              ))}
            </ul>
            {canEdit ? (
              <form
                action={widget}
                className="mt-3 flex flex-wrap items-center gap-2 text-sm"
              >
                <input name="dashboardId" type="hidden" value={dashboard.id} />
                <SelectField
                  hideLabel
                  className="w-36"
                  fullWidth={false}
                  label="Kind"
                  name="kind"
                  options={[
                    { id: "insight", label: "Insight" },
                    { id: "burndown", label: "Burndown" },
                    { id: "velocity", label: "Velocity" },
                    { id: "markdown", label: "Markdown" },
                  ]}
                  size="sm"
                />
                <TextField className="w-40" name="title">
                  <Label className="sr-only">Title</Label>
                  <Input
                    className="!h-8 !min-h-8 !px-2.5 !py-0 !text-[13px] leading-none"
                    placeholder="Title"
                  />
                </TextField>
                <TextField className="w-48" name="body">
                  <Label className="sr-only">Note</Label>
                  <Input
                    className="!h-8 !min-h-8 !px-2.5 !py-0 !text-[13px] leading-none"
                    placeholder="Note"
                  />
                </TextField>
                <Button type="submit">Add widget</Button>
              </form>
            ) : null}
          </section>
        ))}
      </div>
    </div>
  );
}
