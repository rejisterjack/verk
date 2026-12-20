"use client";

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
  { id: "carry", label: "Carry them into the next cycle" },
  { id: "backlog", label: "Move them back to the backlog" },
  { id: "close", label: "Cancel them" },
];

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
      className="space-y-6"
      successMessage="Settings saved"
    >
      <section className="space-y-4 rounded-xl border border-separator bg-overlay p-5 shadow-sm">
        <div>
          <h2 className="font-semibold text-foreground">General</h2>
          <p className="text-xs text-muted">
            Basic team workspace identification
          </p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <TextField isRequired defaultValue={team.name} name="name">
            <Label className="!text-[12px] !font-medium !text-muted">
              Team Name
            </Label>
            <Input />
          </TextField>
          <TextField isRequired defaultValue={team.slug} name="slug">
            <Label className="!text-[12px] !font-medium !text-muted">
              Slug
            </Label>
            <Input />
          </TextField>
        </div>
        <div className="space-y-1">
          <TextField
            defaultValue={team.key ?? ""}
            maxLength={TEAM_KEY_MAX_LENGTH}
            name="key"
          >
            <Label className="!text-[12px] !font-medium !text-muted">
              Identifier
            </Label>
            <Input
              className="uppercase"
              pattern="[A-Za-z][A-Za-z0-9]{0,6}"
              placeholder="ENG"
            />
          </TextField>
          <p className="text-[11px] text-muted">
            The prefix of every issue in this team, like ENG-12. Issues keep
            working under the old identifier after you change it.
          </p>
        </div>
        <SelectField
          clearable
          defaultValue={team.parentId ?? undefined}
          label="Parent team"
          name="parentId"
          options={teams}
          placeholder="No parent"
          size="sm"
        />
        <Switch defaultSelected={team.isPrivate} name="isPrivate" value="true">
          <Switch.Control>
            <Switch.Thumb />
          </Switch.Control>
          <Switch.Content>
            <Label className="!text-[13px] !font-medium !text-foreground">
              Private team
            </Label>
          </Switch.Content>
        </Switch>
      </section>

      <section className="space-y-4 rounded-xl border border-separator bg-overlay p-5 shadow-sm">
        <div>
          <h2 className="font-semibold text-foreground">Estimates</h2>
          <p className="text-sm text-muted">
            The scale people pick from. Issues already estimated keep their
            value when you change it.
          </p>
        </div>
        <SelectField
          defaultValue={normalizeScale(team.estimateScale)}
          label="Estimate scale"
          name="estimateScale"
          options={ESTIMATE_SCALES.map((scale) => ({
            id: scale,
            label: SCALE_LABELS[scale],
          }))}
          size="sm"
        />
      </section>

      <section className="space-y-4 rounded-xl border border-separator bg-overlay p-5 shadow-sm">
        <div>
          <h2 className="font-semibold text-foreground">Sub-issues</h2>
          <p className="text-sm text-muted">
            How parent issues and their sub-issues behave.
          </p>
        </div>
        <Switch
          defaultSelected={team.autoCloseParent ?? false}
          name="autoCloseParent"
          value="true"
        >
          <Switch.Control>
            <Switch.Thumb />
          </Switch.Control>
          <Switch.Content>
            <Label className="!text-[13px] !font-medium !text-foreground">
              Finish the parent when its last sub-issue is done
            </Label>
          </Switch.Content>
        </Switch>
        <Switch
          defaultSelected={team.subIssueInherit ?? true}
          name="subIssueInherit"
          value="true"
        >
          <Switch.Control>
            <Switch.Thumb />
          </Switch.Control>
          <Switch.Content>
            <Label className="!text-[13px] !font-medium !text-foreground">
              New sub-issues copy the parent&apos;s project, cycle and labels
            </Label>
          </Switch.Content>
        </Switch>
      </section>

      <section className="space-y-4 rounded-xl border border-separator bg-overlay p-5 shadow-sm">
        <div>
          <h2 className="font-semibold text-foreground">Rules</h2>
          <p className="text-sm text-muted">
            What happens to issues nobody has touched for a while. The daily
            maintenance run applies both rules.
          </p>
        </div>
        <div className="space-y-3">
          <SelectField
            defaultValue={ruleValue(team.autoArchivePeriod)}
            label="Archive closed issues after"
            name="autoArchivePeriod"
            options={RULE_PERIODS}
            size="sm"
          />
          <p className="text-[11px] text-muted">
            A closed issue moves to the archive, where it stays until somebody
            deletes it. It waits while its parent or a sub-issue is open, or
            until its cycle has been finished for as long.
          </p>
          <SelectField
            defaultValue={ruleValue(team.autoClosePeriod)}
            label="Close inactive issues after"
            name="autoClosePeriod"
            options={RULE_PERIODS}
            size="sm"
          />
          <p className="text-[11px] text-muted">
            An open issue moves to Canceled and its subscribers are told. It
            waits while it is in an active cycle or an unfinished project, has a
            due date still ahead, an SLA still running, or a sub-issue that is
            not ready to close. Change its status to reopen it.
          </p>
        </div>
      </section>

      <section className="space-y-4 rounded-xl border border-separator bg-overlay p-5 shadow-sm">
        <div>
          <h2 className="font-semibold text-foreground">Sprint Cycles</h2>
          <p className="text-xs text-muted">
            Configure default duration and cooldown period between cycles
          </p>
        </div>
        <Switch
          defaultSelected={team.cyclesEnabled ?? false}
          name="cyclesEnabled"
          value="true"
        >
          <Switch.Control>
            <Switch.Thumb />
          </Switch.Control>
          <Switch.Content>
            <Label className="!text-[13px] !font-medium !text-foreground">
              Enable cycles: the next cycle is created automatically
            </Label>
          </Switch.Content>
        </Switch>
        <div className="grid gap-3 sm:grid-cols-2">
          <TextField
            defaultValue={String(team.cycleDurationWeeks)}
            name="cycleDurationWeeks"
          >
            <Label className="!text-[12px] !font-medium !text-muted">
              Cycle duration (weeks)
            </Label>
            <Input max={8} min={1} type="number" />
          </TextField>
          <TextField
            defaultValue={String(team.cycleCooldownDays)}
            name="cycleCooldownDays"
          >
            <Label className="!text-[12px] !font-medium !text-muted">
              Cycle cooldown (days)
            </Label>
            <Input min={0} type="number" />
          </TextField>
          <SelectField
            clearable
            defaultValue={team.cycleStartWeekday ?? undefined}
            label="Starts on"
            name="cycleStartWeekday"
            options={WEEKDAY_OPTIONS}
            placeholder="Day the last one ended"
            size="sm"
          />
          <TextField
            defaultValue={
              team.cycleStartHour != null ? String(team.cycleStartHour) : ""
            }
            name="cycleStartHour"
          >
            <Label className="!text-[12px] !font-medium !text-muted">
              Starts at (hour, {team.timezone})
            </Label>
            <Input max={23} min={0} placeholder="Same time" type="number" />
          </TextField>
          <TextField defaultValue={String(team.upcomingCycles ?? 1)} name="upcomingCycles">
            <Label className="!text-[12px] !font-medium !text-muted">
              Upcoming cycles kept queued
            </Label>
            <Input max={6} min={1} type="number" />
          </TextField>
        </div>
        <p className="text-[11px] text-muted">
          Open work moves into the next cycle when one ends, whatever the cooldown;
          the cooldown only sets when the next one starts.
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          <SelectField
            defaultValue={team.cycleRolloverPolicy ?? "carry"}
            label="Unfinished issues at the end of a cycle"
            name="cycleRolloverPolicy"
            options={ROLLOVER_OPTIONS}
            size="sm"
          />
          <TextField
            defaultValue={String(team.cycleCarryCompletedCycles ?? 0)}
            name="cycleCarryCompletedCycles"
          >
            <Label className="!text-[12px] !font-medium !text-muted">
              Carry finished issues for (cycles)
            </Label>
            <Input max={4} min={0} type="number" />
          </TextField>
        </div>
        <div className="space-y-3">
          <Switch
            defaultSelected={team.cycleAutoAssignDueDate ?? false}
            name="cycleAutoAssignDueDate"
            value="true"
          >
            <Switch.Control>
              <Switch.Thumb />
            </Switch.Control>
            <Switch.Content>
              <Label className="!text-[13px] !font-medium !text-foreground">
                Put issues due inside the active cycle into it
              </Label>
            </Switch.Content>
          </Switch>
          <SelectField
            clearable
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
        </div>
      </section>

      <section className="space-y-4 rounded-xl border border-separator bg-overlay p-5 shadow-sm">
        <div>
          <h2 className="font-semibold text-foreground">Integrations</h2>
          <p className="text-xs text-muted">
            Connect GitHub and Slack for automated notifications and workflows
          </p>
        </div>
        <div className="space-y-3">
          <TextField defaultValue={team.githubRepo ?? ""} name="githubRepo">
            <Label className="!text-[12px] !font-medium !text-muted">
              GitHub repository (owner/repo)
            </Label>
            <Input placeholder="e.g. acme/web-app" />
          </TextField>
          <p className="text-[11px] text-muted">
            Webhook URL is /api/github/webhook. Set GITHUB_WEBHOOK_SECRET and
            GITHUB_TOKEN. A pull request title or branch must include this
            team&apos;s issue key.
          </p>
          <Switch
            defaultSelected={team.githubMergeCompletes}
            name="githubMergeCompletes"
            value="true"
          >
            <Switch.Control>
              <Switch.Thumb />
            </Switch.Control>
            <Switch.Content>
              <Label className="!text-[13px] !font-medium !text-foreground">
                Auto-complete when a linked GitHub PR merges
              </Label>
            </Switch.Content>
          </Switch>
          <TextField
            defaultValue={team.gitlabProject ?? ""}
            name="gitlabProject"
          >
            <Label className="!text-[12px] !font-medium !text-muted">
              GitLab project (group/project)
            </Label>
            <Input placeholder="e.g. acme/web-app" />
          </TextField>
          <p className="text-[11px] text-muted">
            Webhook URL is /api/gitlab/webhook with the Merge request events
            trigger. Set GITLAB_WEBHOOK_SECRET and use it as the webhook secret
            token. A merge request title, description or branch must include
            this team&apos;s issue key. Merging completes issues the same way as
            GitHub.
          </p>
          <TextField
            defaultValue={team.slackWebhookUrl ?? ""}
            name="slackWebhookUrl"
          >
            <Label className="!text-[12px] !font-medium !text-muted">
              Slack incoming webhook
            </Label>
            <Input placeholder="https://hooks.slack.com/services/..." />
          </TextField>
          <p className="text-[11px] text-muted">
            Receives automated alerts on issue creation, assignment, and status
            updates
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <TextField defaultValue={team.slackTeamId ?? ""} name="slackTeamId">
              <Label className="!text-[12px] !font-medium !text-muted">
                Slack workspace id
              </Label>
              <Input placeholder="T01234567" />
            </TextField>
            <TextField
              defaultValue={team.slackChannelId ?? ""}
              name="slackChannelId"
            >
              <Label className="!text-[12px] !font-medium !text-muted">
                Slack channel id (optional)
              </Label>
              <Input placeholder="C01234567" />
            </TextField>
          </div>
          <p className="text-[11px] text-muted">
            Routes /verk commands, @mentions and the message shortcut from this
            Slack workspace (or one channel) to this team. Slack users act as
            the Verk member with the same email. Leave the channel empty to
            cover the whole workspace; leave both empty to use SLACK_TEAM_SLUG.
          </p>
        </div>
      </section>

      <section className="space-y-4 rounded-xl border border-separator bg-overlay p-5 shadow-sm">
        <div>
          <h2 className="font-semibold text-foreground">Triage & SLA</h2>
          <p className="text-xs text-muted">
            Configure default triage ownership, operational windows, and
            priority resolution targets
          </p>
        </div>
        <div className="space-y-3">
          <input name="triageSetting" type="hidden" value="1" />
          <label className="flex items-center gap-2 text-sm">
            <input
              defaultChecked={team.triageEnabled}
              name="triageEnabled"
              type="checkbox"
            />
            Enable Triage and automatic routing
          </label>
          <SelectField
            clearable
            defaultValue={team.triageOwnerId ?? undefined}
            label="Default triage owner"
            name="triageOwnerId"
            options={members.map((member) => ({
              id: member.user.id,
              label: member.user.name ?? member.user.email,
            }))}
            placeholder="None (unassigned queue)"
            size="sm"
          />
          <div className="grid gap-3 sm:grid-cols-2">
            <TextField defaultValue={team.timezone} name="timezone">
              <Label className="!text-[12px] !font-medium !text-muted">
                SLA timezone
              </Label>
              <Input placeholder="UTC" />
            </TextField>
            <TextField defaultValue={team.slaWeekdays} name="slaWeekdays">
              <Label className="!text-[12px] !font-medium !text-muted">
                SLA active weekdays (1=Mon … 7=Sun)
              </Label>
              <Input />
            </TextField>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <TextField
              defaultValue={String(team.slaStartHour)}
              name="slaStartHour"
            >
              <Label className="!text-[12px] !font-medium !text-muted">
                Operating start hour (0-23)
              </Label>
              <Input max={23} min={0} type="number" />
            </TextField>
            <TextField defaultValue={String(team.slaEndHour)} name="slaEndHour">
              <Label className="!text-[12px] !font-medium !text-muted">
                Operating end hour (1-24)
              </Label>
              <Input max={24} min={1} type="number" />
            </TextField>
          </div>
          <div>
            <p className="text-xs font-medium text-foreground">
              Priority SLA targets (hours to resolve)
            </p>
            <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-3">
              {SLA_KEYS.map((key) => (
                <TextField
                  key={key}
                  defaultValue={
                    slaRecord[key] != null ? String(slaRecord[key]) : ""
                  }
                  name={`sla_${key}`}
                >
                  <Label className="!text-[12px] !font-medium !text-muted">
                    {key}
                  </Label>
                  <Input min={0} placeholder="Hours" type="number" />
                </TextField>
              ))}
            </div>
          </div>
        </div>
      </section>

      <Button className="h-8 text-[12px]" size="sm" type="submit">
        Save settings
      </Button>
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
    <Form
      action={action}
      className="space-y-3 rounded-xl border border-danger/40 bg-overlay p-5 shadow-sm"
    >
      <h2 className="font-semibold text-danger">Danger zone</h2>
      <p className="text-sm text-muted">
        Type <code>{teamSlug}</code> to permanently delete this team.
      </p>
      <TextField name="confirm">
        <Label className="sr-only !text-[12px]">Confirm slug</Label>
        <Input placeholder={teamSlug} />
      </TextField>
      <Button
        className="h-8 text-[12px]"
        size="sm"
        type="submit"
        variant="danger"
      >
        Delete team
      </Button>
    </Form>
  );
}
