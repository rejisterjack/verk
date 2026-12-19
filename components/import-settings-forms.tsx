"use client";

import { Checkbox, Form, Input, Label, TextField } from "@heroui/react";

import { SubmitButton as Button } from "@/components/submit-button";

export function ImportApiForm({
  action,
  canStart = true,
  hasCheckpoint = false,
}: {
  action: (formData: FormData) => void | Promise<void>;
  /** Only an admin may start an import: the Linear key is kept, encrypted, until it ends. */
  canStart?: boolean;
  hasCheckpoint?: boolean;
}) {
  return (
    <Form action={action} className="space-y-3">
      <TextField isRequired name="apiKey" type="password">
        <Label className="!text-[12px] !font-medium !text-muted">
          Linear API key
        </Label>
        <Input
          className="!h-8 !min-h-8 !px-2.5 !py-0 !text-[13px] leading-none"
          placeholder="lin_api_…"
        />
      </TextField>
      <TextField name="teamKey">
        <Label className="!text-[12px] !font-medium !text-muted">
          Linear team key (optional)
        </Label>
        <Input
          className="!h-8 !min-h-8 !px-2.5 !py-0 !text-[13px] leading-none"
          placeholder="Defaults to this team's identifier (e.g. ENG)"
        />
      </TextField>
      {hasCheckpoint && (
        <Checkbox name="incremental" value="on">
          <Checkbox.Content>
            <Checkbox.Control>
              <Checkbox.Indicator />
            </Checkbox.Control>
            <Label className="text-[12px] text-muted">
              Import issues changed since the last clean checkpoint. All issue
              identifiers will still be compared.
            </Label>
          </Checkbox.Content>
        </Checkbox>
      )}
      <Checkbox name="dryRun" value="on">
        <Checkbox.Content>
          <Checkbox.Control>
            <Checkbox.Indicator />
          </Checkbox.Control>
          <Label className="!text-[12px] !font-medium text-muted">
            Dry run: count and check only, write nothing
          </Label>
        </Checkbox.Content>
      </Checkbox>
      <Checkbox name="lifecycleRules" value="on">
        <Checkbox.Content>
          <Checkbox.Control>
            <Checkbox.Indicator />
          </Checkbox.Control>
          <Label className="text-[12px] text-muted">
            Apply Linear automatic closing and archiving rules to this team,
            including existing issues
          </Label>
        </Checkbox.Content>
      </Checkbox>
      <Checkbox name="inviteMembers" value="on">
        <Checkbox.Content>
          <Checkbox.Control>
            <Checkbox.Indicator />
          </Checkbox.Control>
          <Label className="!text-[12px] !font-medium text-muted">
            Invite Linear team members who are not members here yet
          </Label>
        </Checkbox.Content>
      </Checkbox>
      {canStart ? null : (
        <p className="text-[12px] text-muted">
          Only a team admin can import from the Linear API.
        </p>
      )}
      <Button
        className="h-8 text-[12px]"
        isDisabled={!canStart}
        size="sm"
        type="submit"
        variant="secondary"
      >
        Start import
      </Button>
    </Form>
  );
}
