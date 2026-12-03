import NextLink from "next/link";
import { notFound } from "next/navigation";

import {
  Button as HeroUIButton,
  Input,
  Label,
  TextField,
} from "@/components/ui/form-controls";
import { SettingsHeader, SettingsPage } from "@/components/settings-page";
import { SubmitButton as Button } from "@/components/submit-button";
import { SelectField } from "@/components/ui/select-field";
import { AUDIT_ACTIONS } from "@/lib/audit";
import { setAuditRetentionAction } from "@/lib/actions/retention";
import { RETENTION_CHOICES } from "@/lib/privacy";
import { requireTeamBySlug } from "@/lib/rbac";
import { listAuditLog } from "@/lib/services/audit";

type Search = { action?: string; from?: string; to?: string; cursor?: string };

export default async function AuditSettingsPage({
  params,
  searchParams,
}: {
  params: Promise<{ teamSlug: string }>;
  searchParams: Promise<Search>;
}) {
  const { teamSlug } = await params;
  const query = await searchParams;
  let teamCtx;

  try {
    teamCtx = await requireTeamBySlug(teamSlug, "ADMIN");
  } catch {
    notFound();
  }
  const { entries, nextCursor } = await listAuditLog(teamCtx.team.id, query);
  const base = `/t/${teamSlug}/settings/audit`;
  const keep = new URLSearchParams();

  for (const key of ["action", "from", "to"] as const) {
    if (query[key]) keep.set(key, query[key]!);
  }
  const older = new URLSearchParams(keep);

  if (nextCursor) older.set("cursor", nextCursor);

  return (
    <SettingsPage width="lg">
      <SettingsHeader
        description="Who changed members, API keys, webhooks, settings and exports. Admins only."
        title="Audit log"
      />
      <div className="mb-3 flex flex-wrap items-end gap-3 text-[12px]">
        <form
          action={setAuditRetentionAction.bind(null, teamSlug)}
          className="flex items-end gap-2"
        >
          <SelectField
            className="w-40"
            defaultValue={String(teamCtx.team.auditRetentionDays)}
            fullWidth={false}
            label="Keep entries for"
            name="days"
            options={RETENTION_CHOICES.map((choice) => ({
              id: String(choice.days),
              label: choice.label,
            }))}
            size="sm"
          />
          <Button size="sm" type="submit" variant="secondary">
            Save
          </Button>
        </form>
        <a
          className="h-8 rounded-md border border-separator px-3 text-[13px] leading-8 hover:bg-default"
          href={`/api/teams/${teamCtx.team.id}/audit/export`}
        >
          Download CSV
        </a>
      </div>
      <form
        action={base}
        className="mb-3 flex flex-wrap items-end gap-2 text-[12px]"
        method="get"
      >
        <SelectField
          className="w-44"
          defaultValue={query.action ?? ""}
          fullWidth={false}
          label="Action"
          name="action"
          options={[
            { id: "", label: "All actions" },
            ...Object.entries(AUDIT_ACTIONS).map(([value, label]) => ({
              id: value,
              label,
            })),
          ]}
          size="sm"
        />
        <TextField className="w-36" defaultValue={query.from ?? ""} name="from">
          <Label className="text-[12px] text-muted">From</Label>
          <Input
            className="!h-8 !min-h-8 !px-2.5 !py-0 !text-[13px] leading-none"
            type="date"
          />
        </TextField>
        <TextField className="w-36" defaultValue={query.to ?? ""} name="to">
          <Label className="text-[12px] text-muted">To</Label>
          <Input
            className="!h-8 !min-h-8 !px-2.5 !py-0 !text-[13px] leading-none"
            type="date"
          />
        </TextField>
        <HeroUIButton
          className="h-8 px-3 text-[13px]"
          size="sm"
          type="submit"
          variant="outline"
        >
          Filter
        </HeroUIButton>
      </form>

      {entries.length === 0 ? (
        <p className="py-6 text-[13px] text-muted">Nothing logged yet.</p>
      ) : (
        <ul className="divide-y divide-separator rounded-lg border border-separator text-[13px]">
          {entries.map((entry) => (
            <li key={entry.id} className="flex items-start gap-3 px-3 py-2">
              <time
                className="w-36 shrink-0 text-[12px] text-muted"
                dateTime={entry.createdAt.toISOString()}
                title={entry.createdAt.toISOString()}
              >
                {entry.createdAt.toISOString().slice(0, 16).replace("T", " ")}
              </time>
              <div className="min-w-0 flex-1">
                <p>{entry.summary}</p>
                <p className="text-[12px] text-muted">
                  {entry.actorLabel || "System"} ·{" "}
                  {AUDIT_ACTIONS[entry.action as keyof typeof AUDIT_ACTIONS] ??
                    entry.action}
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}
      {nextCursor ? (
        <NextLink
          className="mt-3 inline-block text-[13px] text-accent hover:underline"
          href={`${base}?${older.toString()}`}
        >
          Older entries →
        </NextLink>
      ) : null}
    </SettingsPage>
  );
}
