import { headers } from "next/headers";
import { notFound } from "next/navigation";

import {
  Checkbox,
  Input,
  Label,
  TextField,
} from "@/components/ui/form-controls";
import { AskSettings } from "@/components/ask-settings";
import { ViewToolbar } from "@/components/page-header";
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
  }
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? "http";
  const origin = process.env.AUTH_URL ?? `${proto}://${host}`;

  return (
    <div className="max-w-2xl px-4 py-3">
      <ViewToolbar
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
      <form action={addForm} className="mt-6 space-y-2 text-sm">
        <h2 className="font-medium">Another form</h2>
        <TextField isRequired className="w-64" name="name">
          <Label className="sr-only">Name</Label>
          <Input className={compactInput} placeholder="Name" />
        </TextField>
        <div className="flex flex-wrap gap-3 text-[12px]">
          {["details", "name", "email", "priority", "label", "project"].map(
            (field) => (
              <Checkbox key={field} name={field} value="on">
                <Checkbox.Content>
                  <Checkbox.Control>
                    <Checkbox.Indicator />
                  </Checkbox.Control>
                  <Label className="text-[12px]">{field}</Label>
                </Checkbox.Content>
              </Checkbox>
            ),
          )}
        </div>
        <div className="flex gap-2">
          <TextField className="w-48" name="showField">
            <Label className="sr-only">Show if field</Label>
            <Input className={compactInput} placeholder="Show if field" />
          </TextField>
          <TextField className="w-48" name="showEquals">
            <Label className="sr-only">equals</Label>
            <Input className={compactInput} placeholder="equals" />
          </TextField>
        </div>
        <Button type="submit">Create form</Button>
        <ul className="text-[12px] text-muted">
          {forms.map((form) => (
            <li key={form.id}>
              {form.name} · {form.prefix}
            </li>
          ))}
        </ul>
      </form>
    </div>
  );
}
