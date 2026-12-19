import NextLink from "next/link";
import { notFound, redirect } from "next/navigation";

import { IntakeForm } from "@/components/intake-form";
import { ViewToolbar } from "@/components/page-header";
import { requireTeamBySlug } from "@/lib/rbac";
import * as issuesService from "@/lib/services/issues";
import { listLabels } from "@/lib/services/labels";
import {
  addCustomerRequest,
  createCustomer,
  listTemplates,
} from "@/lib/services/surface";

export default async function IntakePage({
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
  const [templates, labels] = await Promise.all([
    listTemplates(teamCtx.team.id),
    listLabels(teamCtx.team.id),
  ]);
  const teamId = teamCtx.team.id;

  async function submit(formData: FormData) {
    "use server";
    const actor = await requireTeamBySlug(teamSlug, "MEMBER");
    if (actor.team.id !== teamId) notFound();
    const userId = actor.user.id;
    const template = (await listTemplates(teamId)).find(
      (item) => item.id === String(formData.get("templateId") ?? ""),
    );
    const detail = String(formData.get("detail") ?? "").trim();
    const customerName = String(formData.get("customer") ?? "").trim();
    const issue = await issuesService.createIssue(teamId, userId, {
      title: template?.title || detail || "Intake",
      description: [template?.description, detail].filter(Boolean).join("\n\n"),
      priority: String(
        formData.get("priority") || template?.priority || "NONE",
      ),
      estimate: String(
        formData.get("estimate") || template?.estimate || "NONE",
      ),
      status: "BACKLOG",
      labelIds: template?.labelIds,
    });

    if (customerName) {
      const customer = await createCustomer(teamId, { name: customerName });

      await addCustomerRequest(
        teamId,
        customer.id,
        {
          body: detail || template?.title || "Request",
          issueId: issue.id,
        },
        { userId, role: actor.membership.role },
      );
    }
    redirect(`/t/${teamSlug}/issues/${issue.number}`);
  }

  return (
    <div className="flex flex-col">
      <ViewToolbar
        actions={
          <NextLink
            className="inline-flex h-7 items-center rounded-md border border-separator bg-surface px-2.5 text-[12px] font-medium text-foreground transition-colors hover:bg-default"
            href={`/t/${teamSlug}/settings/templates`}
          >
            Manage templates →
          </NextLink>
        }
        description="Create an issue from a template. Add a customer name to record a linked request."
        title="Intake"
      />
      <div className="mx-auto w-full max-w-2xl px-4 py-6 md:px-6">
        <IntakeForm
          action={submit}
          templates={templates.map((template) => ({
            id: template.id,
            name: template.name,
            priority: template.priority,
            estimate: template.estimate,
            labelId: template.labelId,
            labelName:
              labels
                .filter((label) => template.labelIds.includes(label.id))
                .map((label) => label.name)
                .join(", ") || null,
          }))}
        />
      </div>
    </div>
  );
}
