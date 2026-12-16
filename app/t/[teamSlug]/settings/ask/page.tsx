import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { notFound } from "next/navigation";

import {
  CheckboxField,
  Input,
  Label,
  TextField,
} from "@/components/ui/form-controls";
import { AskSettings } from "@/components/ask-settings";
import { SettingsHeader, SettingsPage } from "@/components/settings-page";
import { requireTeamBySlug } from "@/lib/rbac";
import { createAskForm, getAskLink, listAskForms } from "@/lib/services/asks";
import { SubmitButton as Button } from "@/components/submit-button";

const compactInput = "!h-8 !min-h-8 !px-2.5 !py-0 !text-[13px] leading-none";

export default async function AskSettingsPage({
  params,
}: {
  params: Promise<{ teamSlug: string }>;
}) {
  const { teamSlug } = await params;
  let teamCtx;

  try {
    teamCtx = await requireTeamBySlug(teamSlug, "ADMIN");
  } catch {
    notFound();
  }
  const link = await getAskLink(teamCtx.team.id, teamCtx.membership.role);
  const forms = await listAskForms(teamCtx.team.id);

  async function addForm(formData: FormData) {
    "use server";
    const ctx = await requireTeamBySlug(teamSlug, "ADMIN");
    const fields = [
      "title",
      "details",
      "name",
      "email",
      "priority",
      "label",
      "project",
    ].filter((field) => formData.get(field) === "on" || field === "title");
    const showField = String(formData.get("showField") ?? "");
    const showEquals = String(formData.get("showEquals") ?? "");

    await createAskForm(
      ctx.team.id,
      String(formData.get("name") ?? "Ask"),
      fields,
      showField && showEquals ? { field: showField, equals: showEquals } : null,
      ctx.membership.role,
    );
    revalidatePath(`/t/${teamSlug}/settings/ask`);
  }
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:23817";
  const proto = h.get("x-forwarded-proto") ?? "http";
  const origin = process.env.AUTH_URL ?? `${proto}://${host}`;

  return (
    <SettingsPage width="md">
      <SettingsHeader
        description="A public form anyone can use to send your team a request, with no account. Requests arrive in Triage. Admins only."
        title="Ask link"
      />
      <AskSettings
        link={
          link
            ? {
                enabled: link.enabled,
                heading: link.heading,
                prefix: link.prefix,
              }
            : null
        }
        origin={origin}
        teamSlug={teamSlug}
      />
      <form
        action={addForm}
        className="mt-6 space-y-3 rounded-xl border border-separator bg-overlay p-5 text-sm shadow-sm"
      >
        <h2 className="font-semibold text-foreground">Additional ask forms</h2>
        <TextField isRequired className="w-full sm:w-64" name="name">
          <Label className="sr-only">Name</Label>
          <Input className={compactInput} placeholder="Name" />
        </TextField>
        <div className="flex flex-wrap gap-3 text-[12px]">
          {["details", "name", "email", "priority", "label", "project"].map(
            (field) => (
              <CheckboxField
                key={field}
                label={field}
                labelClassName="!text-[12px] text-foreground"
                name={field}
                value="on"
              />
            ),
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <TextField className="w-full sm:w-48" name="showField">
            <Label className="sr-only">Show if field</Label>
            <Input className={compactInput} placeholder="Show if field" />
          </TextField>
          <TextField className="w-full sm:w-48" name="showEquals">
            <Label className="sr-only">equals</Label>
            <Input className={compactInput} placeholder="equals" />
          </TextField>
        </div>
        <Button className="h-8 text-[12px]" size="sm" type="submit">
          Create form
        </Button>
        <ul className="text-[12px] text-muted">
          {forms.map((form) => (
            <li key={form.id}>
              {form.name} · {form.prefix}
            </li>
          ))}
        </ul>
      </form>
    </SettingsPage>
  );
}
