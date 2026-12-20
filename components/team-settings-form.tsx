"use client";

import type { ReactNode } from "react";

import { Form, Input, Label, Switch, TextField } from "@heroui/react";

import { ActionForm } from "@/components/ui/action-form";
import { SelectField } from "@/components/ui/select-field";
import {
  ESTIMATE_SCALES,
  normalizeScale,
  SCALE_LABELS,
} from "@/lib/estimate-points";
import { LIFECYCLE_PERIOD_MONTHS, PERIOD_LABELS } from "@/lib/issue-lifecycle";
import { SubmitButton as Button } from "@/components/submit-button";
import { TEAM_KEY_MAX_LENGTH } from "@/lib/team-key";

type Member = {
  user: { id: string; name: string | null; email: string };
};

type TeamSettings = {
  name: string;
  slug: string;
  key?: string | null;
  cycleDurationWeeks: number;
  cycleCooldownDays: number;
  cycleStartWeekday?: number | null;
  cycleStartHour?: number | null;
  cycleRolloverPolicy?: string | null;
  cycleCarryCompletedCycles?: number | null;
  cycleAutoAssignDueDate?: boolean | null;
  cycleDefaultAssigneeId?: string | null;
  upcomingCycles?: number | null;
  cyclesEnabled?: boolean;
  githubRepo: string | null;
  githubMergeCompletes: boolean;
  gitlabProject?: string | null;
  slackWebhookUrl: string | null;
  slackTeamId?: string | null;
  slackChannelId?: string | null;
  triageEnabled: boolean;
  triageOwnerId: string | null;
  timezone: string;
  slaWeekdays: string;
  slaStartHour: number;
  slaEndHour: number;
  slaHours: unknown;
  isPrivate?: boolean;
  parentId?: string | null;
  autoCloseParent?: boolean;
  subIssueInherit?: boolean;
  estimateScale?: string;
  autoArchivePeriod?: number | null;
  autoClosePeriod?: number | null;
};

type TeamOption = { id: string; label: string };

const SLA_KEYS = ["URGENT", "HIGH", "MEDIUM", "LOW", "NONE"] as const;

/** A rule is off (`never`) or runs after one of the periods Linear offers. */
const RULE_OFF = { id: "never", label: "Never" };
const RULE_PERIODS = [
  RULE_OFF,
  ...LIFECYCLE_PERIOD_MONTHS.map((months) => ({
    id: String(months),
    label: PERIOD_LABELS[months],
  })),
];
const ruleValue = (period: number | null | undefined) =>
  period != null ? String(period) : RULE_OFF.id;

/** ISO weekdays, 1 = Monday; the value a cycle schedule stores. */
const WEEKDAY_OPTIONS = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
].map((label, index) => ({ id: String(index + 1), label }));

const ROLLOVER_OPTIONS = [
  { id: "carry", label: "Carry into next cycle" },
  { id: "backlog", label: "Move to backlog" },
  { id: "close", label: "Cancel" },
];

function Section({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section className="space-y-2">
      <div className="px-0.5">
        <h2 className="text-[12px] font-medium text-muted">{title}</h2>
        {description ? (
          <p className="mt-0.5 text-[12px] text-muted">{description}</p>
        ) : null}
      </div>
      <div className="divide-y divide-separator/70 rounded-lg border border-separator bg-surface/40">
        {children}
      </div>
    </section>
  );
}

function Row({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2.5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
      <div className="min-w-0 flex-1">
        <div className="text-[13px] font-medium text-foreground">{label}</div>
        {hint ? <p className="mt-0.5 text-[12px] text-muted">{hint}</p> : null}
      </div>
      <div className="w-full shrink-0 sm:w-60">{children}</div>
    </div>
  );
}

function ToggleRow({
  label,
  hint,
  name,
  defaultSelected,
}: {
  label: string;
  hint?: string;
  name: string;
  defaultSelected?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-4 px-4 py-3">
      <div className="min-w-0 flex-1">
        <div className="text-[13px] font-medium text-foreground">{label}</div>
        {hint ? <p className="mt-0.5 text-[12px] text-muted">{hint}</p> : null}
      </div>
      <Switch
        aria-label={label}
        className="shrink-0"
        defaultSelected={defaultSelected}
        name={name}
        value="true"
      >
        <Switch.Control>
          <Switch.Thumb />
        </Switch.Control>
      </Switch>
    </div>
  );
}

export function TeamSettingsForm({
  action,
  team,
  members,
  teams = [],
}: {
  action: (formData: FormData) => void | Promise<void>;
  team: TeamSettings;
  members: Member[];
  teams?: TeamOption[];
}) {
  const slaRecord =
    team.slaHours &&
    typeof team.slaHours === "object" &&
    !Array.isArray(team.slaHours)
      ? (team.slaHours as Record<string, number>)
      : {};

  return (
    <ActionForm
      action={action}
      className="space-y-7"
      successMessage="Settings saved"
    >
      <Section title="Identity">
        <Row label="Name">
          <TextField
            isRequired
            aria-label="Team name"
            defaultValue={team.name}
            name="name"
          >
            <Label className="sr-only">Team Name</Label>
            <Input className="!h-8 !min-h-8 text-[13px]" />
          </TextField>
        </Row>
        <Row label="Slug">
          <TextField
            isRequired
            aria-label="Team slug"
            defaultValue={team.slug}
            name="slug"
          >
            <Label className="sr-only">Slug</Label>
            <Input className="!h-8 !min-h-8 text-[13px]" />
          </TextField>
        </Row>
        <Row
          hint="Issue prefix (e.g. ENG-12). Old keys keep resolving after a change."
          label="Identifier"
        >
          <TextField
            aria-label="Identifier"
            defaultValue={team.key ?? ""}
            maxLength={TEAM_KEY_MAX_LENGTH}
            name="key"
          >
            <Label className="sr-only">Identifier</Label>
            <Input
              className="!h-8 !min-h-8 text-[13px] uppercase"
              pattern="[A-Za-z][A-Za-z0-9]{0,6}"
              placeholder="ENG"
            />
          </TextField>
        </Row>
        <Row label="Parent team">
          <SelectField
            clearable
            hideLabel
            aria-label="Parent team"
            defaultValue={team.parentId ?? undefined}
            label="Parent team"
            name="parentId"
            options={teams}
            placeholder="No parent"
            size="sm"
          />
        </Row>
        <ToggleRow
          defaultSelected={team.isPrivate}
          hint="Only invited members can view or join this team."
          label="Private team"
          name="isPrivate"
        />
      </Section>

      <Section title="Estimates & sub-issues">
        <Row
          hint="Existing issues keep their saved estimate values."
          label="Estimate scale"
        >
          <SelectField
            hideLabel
            aria-label="Estimate scale"
            defaultValue={normalizeScale(team.estimateScale)}
            label="Estimate scale"
            name="estimateScale"
            options={ESTIMATE_SCALES.map((scale) => ({
              id: scale,
              label: SCALE_LABELS[scale],
            }))}
            size="sm"
          />
        </Row>
        <ToggleRow
          defaultSelected={team.autoCloseParent ?? false}
          label="Finish parent when last sub-issue is done"
          name="autoCloseParent"
        />
        <ToggleRow
          defaultSelected={team.subIssueInherit ?? true}
          label="Copy parent project, cycle and labels to new sub-issues"
          name="subIssueInherit"
        />
      </Section>

      <Section title="Auto-archive & close rules">
        <Row
          hint="Applies daily once parent/sub-issues and cycles have finished."
          label="Archive closed issues after"
        >
          <SelectField
            hideLabel
            aria-label="Archive closed issues after"
            defaultValue={ruleValue(team.autoArchivePeriod)}
            label="Archive closed issues after"
            name="autoArchivePeriod"
            options={RULE_PERIODS}
            size="sm"
          />
        </Row>
        <Row
          hint="Moves stale open issues to Canceled (skips active cycles, unfinished projects, future due dates, and running SLAs)."
          label="Close inactive issues after"
        >
          <SelectField
            hideLabel
            aria-label="Close inactive issues after"
            defaultValue={ruleValue(team.autoClosePeriod)}
            label="Close inactive issues after"
            name="autoClosePeriod"
            options={RULE_PERIODS}
            size="sm"
          />
        </Row>
      </Section>

      <Section title="Cycles">
        <ToggleRow
          defaultSelected={team.cyclesEnabled ?? false}
          hint="Automatically creates upcoming cycles on your schedule."
          label="Enable cycles"
          name="cyclesEnabled"
        />
        <Row label="Cycle duration (weeks)">
          <TextField
            aria-label="Cycle duration"
            defaultValue={String(team.cycleDurationWeeks)}
            name="cycleDurationWeeks"
          >
            <Label className="sr-only">Cycle duration (weeks)</Label>
            <Input
              className="!h-8 !min-h-8 text-[13px]"
              max={8}
              min={1}
              type="number"
            />
          </TextField>
        </Row>
        <Row label="Cooldown (days)">
          <TextField
            aria-label="Cycle cooldown"
            defaultValue={String(team.cycleCooldownDays)}
            name="cycleCooldownDays"
          >
            <Label className="sr-only">Cycle cooldown (days)</Label>
            <Input className="!h-8 !min-h-8 text-[13px]" min={0} type="number" />
          </TextField>
        </Row>
        <Row label="Starts on">
          <SelectField
            clearable
            hideLabel
            aria-label="Starts on"
            defaultValue={team.cycleStartWeekday ?? undefined}
            label="Starts on"
            name="cycleStartWeekday"
            options={WEEKDAY_OPTIONS}
            placeholder="Day last cycle ended"
            size="sm"
          />
        </Row>
        <Row hint={`Hour in ${team.timezone} (0–23).`} label="Starts at">
          <TextField
            aria-label="Starts at hour"
            defaultValue={
              team.cycleStartHour != null ? String(team.cycleStartHour) : ""
            }
            name="cycleStartHour"
          >
            <Label className="sr-only">Starts at hour</Label>
            <Input
              className="!h-8 !min-h-8 text-[13px]"
              max={23}
              min={0}
              placeholder="Same time"
              type="number"
            />
          </TextField>
        </Row>
        <Row label="Upcoming cycles queued">
          <TextField
            aria-label="Upcoming cycles queued"
            defaultValue={String(team.upcomingCycles ?? 1)}
            name="upcomingCycles"
          >
            <Label className="sr-only">Upcoming cycles queued</Label>
            <Input
              className="!h-8 !min-h-8 text-[13px]"
              max={6}
              min={1}
              type="number"
            />
          </TextField>
        </Row>
        <Row label="Unfinished issues at cycle end">
          <SelectField
            hideLabel
            aria-label="Unfinished issues at cycle end"
            defaultValue={team.cycleRolloverPolicy ?? "carry"}
            label="Unfinished issues at the end of a cycle"
            name="cycleRolloverPolicy"
            options={ROLLOVER_OPTIONS}
            size="sm"
          />
        </Row>
        <Row label="Carry finished issues (cycles)">
          <TextField
            aria-label="Carry finished issues for cycles"
            defaultValue={String(team.cycleCarryCompletedCycles ?? 0)}
            name="cycleCarryCompletedCycles"
          >
            <Label className="sr-only">Carry finished issues for (cycles)</Label>
            <Input
              className="!h-8 !min-h-8 text-[13px]"
              max={4}
              min={0}
              type="number"
            />
          </TextField>
        </Row>
        <ToggleRow
          defaultSelected={team.cycleAutoAssignDueDate ?? false}
          label="Put issues due inside active cycle into it"
          name="cycleAutoAssignDueDate"
        />
        <Row label="Default cycle assignee">
          <SelectField
            clearable
            hideLabel
            aria-label="Default cycle assignee"
            defaultValue={team.cycleDefaultAssigneeId ?? undefined}
            label="Assign unassigned cycle issues to"
            name="cycleDefaultAssigneeId"
            options={members.map((member) => ({
              id: member.user.id,
              label: member.user.name || member.user.email,
            }))}
            placeholder="Leave unassigned"
            size="sm"
          />
        </Row>
      </Section>

      <Section title="Integrations">
        <Row
          hint="Webhook: /api/github/webhook. Include the issue key in PR titles or branches."
          label="GitHub repository"
        >
          <TextField
            aria-label="GitHub repository"
            defaultValue={team.githubRepo ?? ""}
            name="githubRepo"
          >
            <Label className="sr-only">GitHub repository</Label>
            <Input
              className="!h-8 !min-h-8 text-[13px]"
              placeholder="owner/repo"
            />
          </TextField>
        </Row>
        <ToggleRow
          defaultSelected={team.githubMergeCompletes}
          label="Auto-complete on merged GitHub PR"
          name="githubMergeCompletes"
        />
        <Row
          hint="Webhook: /api/gitlab/webhook (Merge request events)."
          label="GitLab project"
        >
          <TextField
            aria-label="GitLab project"
            defaultValue={team.gitlabProject ?? ""}
            name="gitlabProject"
          >
            <Label className="sr-only">GitLab project</Label>
            <Input
              className="!h-8 !min-h-8 text-[13px]"
              placeholder="group/project"
            />
          </TextField>
        </Row>
        <Row
          hint="Receives alerts on issue creation, assignment, and status changes."
          label="Slack incoming webhook"
        >
          <TextField
            aria-label="Slack incoming webhook"
            defaultValue={team.slackWebhookUrl ?? ""}
            name="slackWebhookUrl"
          >
            <Label className="sr-only">Slack incoming webhook</Label>
            <Input
              className="!h-8 !min-h-8 text-[13px]"
              placeholder="https://hooks.slack.com/..."
            />
          </TextField>
        </Row>
        <Row
          hint="Routes /verk commands and mentions to this team."
          label="Slack workspace ID"
        >
          <TextField
            aria-label="Slack workspace id"
            defaultValue={team.slackTeamId ?? ""}
            name="slackTeamId"
          >
            <Label className="sr-only">Slack workspace id</Label>
            <Input
              className="!h-8 !min-h-8 text-[13px]"
              placeholder="T01234567"
            />
          </TextField>
        </Row>
        <Row hint="Optional — leave empty to cover whole workspace." label="Slack channel ID">
          <TextField
            aria-label="Slack channel id"
            defaultValue={team.slackChannelId ?? ""}
            name="slackChannelId"
          >
            <Label className="sr-only">Slack channel id</Label>
            <Input
              className="!h-8 !min-h-8 text-[13px]"
              placeholder="C01234567"
            />
          </TextField>
        </Row>
      </Section>

      <Section title="Triage & SLA">
        <input name="triageSetting" type="hidden" value="1" />
        <ToggleRow
          defaultSelected={team.triageEnabled}
          hint="Route incoming issues through the Triage queue first."
          label="Enable triage"
          name="triageEnabled"
        />
        <Row label="Default triage owner">
          <SelectField
            clearable
            hideLabel
            aria-label="Default triage owner"
            defaultValue={team.triageOwnerId ?? undefined}
            label="Default triage owner"
            name="triageOwnerId"
            options={members.map((member) => ({
              id: member.user.id,
              label: member.user.name ?? member.user.email,
            }))}
            placeholder="Unassigned queue"
            size="sm"
          />
        </Row>
        <Row label="SLA timezone">
          <TextField
            aria-label="SLA timezone"
            defaultValue={team.timezone}
            name="timezone"
          >
            <Label className="sr-only">SLA timezone</Label>
            <Input className="!h-8 !min-h-8 text-[13px]" placeholder="UTC" />
          </TextField>
        </Row>
        <Row hint="1 = Mon … 7 = Sun." label="Active weekdays">
          <TextField
            aria-label="SLA active weekdays"
            defaultValue={team.slaWeekdays}
            name="slaWeekdays"
          >
            <Label className="sr-only">SLA active weekdays</Label>
            <Input className="!h-8 !min-h-8 text-[13px]" />
          </TextField>
        </Row>
        <Row label="Operating hours">
          <div className="grid grid-cols-2 gap-2">
            <TextField
              aria-label="Operating start hour"
              defaultValue={String(team.slaStartHour)}
              name="slaStartHour"
            >
              <Label className="sr-only">Start hour</Label>
              <Input
                className="!h-8 !min-h-8 text-[13px]"
                max={23}
                min={0}
                placeholder="Start"
                type="number"
              />
            </TextField>
            <TextField
              aria-label="Operating end hour"
              defaultValue={String(team.slaEndHour)}
              name="slaEndHour"
            >
              <Label className="sr-only">End hour</Label>
              <Input
                className="!h-8 !min-h-8 text-[13px]"
                max={24}
                min={1}
                placeholder="End"
                type="number"
              />
            </TextField>
          </div>
        </Row>
        <div className="space-y-2.5 px-4 py-3.5">
          <div className="text-[13px] font-medium text-foreground">
            Priority SLA targets (hours)
          </div>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
            {SLA_KEYS.map((key) => (
              <TextField
                key={key}
                defaultValue={
                  slaRecord[key] != null ? String(slaRecord[key]) : ""
                }
                name={`sla_${key}`}
              >
                <Label className="!text-[11px] !font-medium !text-muted">
                  {key}
                </Label>
                <Input
                  className="!h-8 !min-h-8 text-[12px]"
                  min={0}
                  placeholder="—"
                  type="number"
                />
              </TextField>
            ))}
          </div>
        </div>
      </Section>

      <div className="flex justify-end pt-1">
        <Button className="h-8 px-4 text-[12px]" size="sm" type="submit">
          Save changes
        </Button>
      </div>
    </ActionForm>
  );
}

export function TeamDeleteForm({
  action,
  teamSlug,
}: {
  action: (formData: FormData) => void | Promise<void>;
  teamSlug: string;
}) {
  return (
    <section className="space-y-2">
      <h2 className="px-0.5 text-[12px] font-medium text-danger">
        Danger zone
      </h2>
      <Form
        action={action}
        className="flex flex-col gap-3 rounded-lg border border-danger/30 bg-surface/40 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between"
      >
        <div className="min-w-0">
          <div className="text-[13px] font-medium text-foreground">
            Delete team
          </div>
          <p className="mt-0.5 text-[12px] text-muted">
            Type <code className="font-mono">{teamSlug}</code> to permanently
            delete this team.
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <TextField name="confirm">
            <Label className="sr-only">Confirm slug</Label>
            <Input
              className="!h-8 !min-h-8 w-36 text-[12px]"
              placeholder={teamSlug}
            />
          </TextField>
          <Button
            className="h-8 shrink-0 text-[12px]"
            size="sm"
            type="submit"
            variant="danger"
          >
            Delete
          </Button>
        </div>
      </Form>
    </section>
  );
}
