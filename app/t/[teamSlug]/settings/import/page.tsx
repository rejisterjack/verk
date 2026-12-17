import { notFound, redirect } from "next/navigation";

import { ImportApiForm } from "@/components/import-settings-forms";
import { SettingsHeader, SettingsPage } from "@/components/settings-page";
import { SettingsTabs } from "@/components/settings-tabs";
import { SubmitButton as Button } from "@/components/submit-button";
import { rateLimitShared } from "@/lib/rate-limit";
import { requireTeamBySlug } from "@/lib/rbac";
import * as importService from "@/lib/services/import";

export default async function ImportPage({
  params,
  searchParams,
}: {
  params: Promise<{ teamSlug: string }>;
  searchParams: Promise<{
    created?: string;
    total?: string;
    errors?: string;
  }>;
}) {
  const { teamSlug } = await params;
  const query = await searchParams;
  let teamCtx;

  try {
    teamCtx = await requireTeamBySlug(teamSlug);
  } catch {
    notFound();
  }

  const teamId = teamCtx.team.id;
  const userId = teamCtx.user.id!;
  const errorList = query.errors
    ? decodeURIComponent(query.errors).split("\n").filter(Boolean)
    : [];

  async function importCsv(formData: FormData) {
    "use server";
    const file = formData.get("file");

    if (!(file instanceof File)) return;
    if (!(await rateLimitShared(`import:${teamId}`)).ok) {
      redirect(
        `/t/${teamSlug}/settings/import?errors=${encodeURIComponent("Too many requests")}`,
      );
    }
    const text = await file.text();
    const result = await importService.importLinearCsv(teamId, userId, text);
    const qs = new URLSearchParams({
      created: String(result.created),
      total: String(result.total),
    });

    if (result.errors.length) {
      qs.set("errors", result.errors.slice(0, 20).join("\n"));
    }
    redirect(`/t/${teamSlug}/settings/import?${qs.toString()}`);
  }

  async function importApi(formData: FormData) {
    "use server";
    const apiKey = String(formData.get("apiKey") ?? "").trim();
    const teamKey = String(formData.get("teamKey") ?? "").trim() || undefined;

    if (!apiKey) return;
    if (!(await rateLimitShared(`import:${teamId}`)).ok) {
      redirect(
        `/t/${teamSlug}/settings/import?errors=${encodeURIComponent("Too many requests")}`,
      );
    }
    try {
      const result = await importService.importFromLinearApi(
        teamId,
        userId,
        apiKey,
        teamKey,
      );
      const qs = new URLSearchParams({
        created: String(result.created),
        total: String(result.total),
      });

      if (result.errors?.length) {
        qs.set("errors", result.errors.slice(0, 20).join("\n"));
      }
      redirect(`/t/${teamSlug}/settings/import?${qs.toString()}`);
    } catch (e) {
      redirect(
        `/t/${teamSlug}/settings/import?created=0&total=0&errors=${encodeURIComponent(
          e instanceof Error ? e.message : "Import failed",
        )}`,
      );
    }
  }

  return (
    <SettingsPage width="md">
      <SettingsHeader
        description="Bring issues from Linear via CSV export or personal API key, or upload any generic CSV."
        title="Import from Linear"
      />
      <SettingsTabs
        tabs={[
          {
            label: "Linear",
            href: `/t/${teamSlug}/settings/import`,
            active: true,
          },
          {
            label: "CSV (Jira, GitHub, Asana…)",
            href: `/t/${teamSlug}/settings/import/csv`,
            active: false,
          },
        ]}
      />

      {query.created != null ? (
        <div className="mb-6 rounded-xl border border-separator bg-surface/60 p-4 text-sm">
          <p className="font-medium">
            Imported {query.created} of {query.total} issues
          </p>
          {errorList.length ? (
            <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-danger">
              {errorList.map((err) => (
                <li key={err}>{err}</li>
              ))}
            </ul>
          ) : (
            <p className="mt-1 text-xs text-muted">No errors.</p>
          )}
        </div>
      ) : null}

      <div className="space-y-5">
        <section className="space-y-3 rounded-xl border border-separator bg-overlay p-5 shadow-sm">
          <h2 className="text-[14px] font-semibold text-foreground">
            CSV import
          </h2>
          <p className="text-[13px] text-muted">
            In Linear: Issues → Export CSV. Columns are matched by name: ID,
            Title, Description, Status, Priority, Estimate, Due Date, Assignee
            (by email), Labels, Project, Parent issue and Cycle. Parents are
            linked after every row is created.
          </p>
          <form action={importCsv} className="space-y-3">
            <input
              required
              accept=".csv,text/csv"
              className="block w-full rounded-md border border-separator bg-surface px-3 py-2 text-[13px] text-foreground file:mr-3 file:rounded file:border-0 file:bg-default file:px-2.5 file:py-1 file:text-[12px] file:font-medium"
              name="file"
              type="file"
            />
            <Button className="h-8 text-[12px]" size="sm" type="submit">
              Upload CSV
            </Button>
          </form>
        </section>

        <section className="space-y-3 rounded-xl border border-separator bg-overlay p-5 shadow-sm">
          <h2 className="text-[14px] font-semibold text-foreground">
            Linear API import
          </h2>
          <p className="text-[13px] text-muted">
            Paste a Linear personal API key. Imports up to 2,000 issues (Linear
            API cap for this launch). Keys are used once and not stored.
          </p>
          <ImportApiForm action={importApi} />
        </section>
      </div>
    </SettingsPage>
  );
}
