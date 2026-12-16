"use client";

import { Form, Input, Label, TextArea, TextField } from "@heroui/react";
import { useState } from "react";

import { SubmitButton as Button } from "@/components/submit-button";
import { SelectField } from "@/components/ui/select-field";
import {
  createDocumentAction,
  updateDocumentAction,
} from "@/lib/actions/documents";
import { isOfflineEnabled } from "@/lib/offline/feature";

type LinkOption = { id: string; name: string };

function LinkFields({
  projects,
  initiatives,
  projectId,
  initiativeId,
}: {
  projects?: LinkOption[];
  initiatives?: LinkOption[];
  projectId?: string | null;
  initiativeId?: string | null;
}) {
  if (!projects?.length && !initiatives?.length) return null;

  return (
    <div className="flex flex-wrap gap-3">
      {projects ? (
        <SelectField
          className="min-w-40"
          defaultValue={projectId ?? ""}
          fullWidth={false}
          label="Project"
          name="projectId"
          options={[
            { id: "", label: "None" },
            ...projects.map((project) => ({
              id: project.id,
              label: project.name,
            })),
          ]}
          size="sm"
        />
      ) : null}
      {initiatives ? (
        <SelectField
          className="min-w-40"
          defaultValue={initiativeId ?? ""}
          fullWidth={false}
          label="Initiative"
          name="initiativeId"
          options={[
            { id: "", label: "None" },
            ...initiatives.map((initiative) => ({
              id: initiative.id,
              label: initiative.name,
            })),
          ]}
          size="sm"
        />
      ) : null}
    </div>
  );
}

export function CreateDocumentForm({
  teamSlug,
  projects,
  initiatives,
  hiddenProjectId,
  hiddenInitiativeId,
  redirectTo,
}: {
  teamSlug: string;
  projects?: LinkOption[];
  initiatives?: LinkOption[];
  hiddenProjectId?: string;
  hiddenInitiativeId?: string;
  redirectTo?: string;
}) {
  return (
    <Form
      data-compact-form
      action={async (formData) => {
        formData.set("teamSlug", teamSlug);
        await createDocumentAction(formData);
      }}
      className="space-y-2"
    >
      {hiddenProjectId ? (
        <input name="projectId" type="hidden" value={hiddenProjectId} />
      ) : null}
      {hiddenInitiativeId ? (
        <input name="initiativeId" type="hidden" value={hiddenInitiativeId} />
      ) : null}
      {redirectTo ? (
        <input name="redirectTo" type="hidden" value={redirectTo} />
      ) : null}
      <TextField isRequired name="title">
        <Label className="!text-[12px] !font-medium !text-muted">Title</Label>
        <Input
          className="!h-7 !min-h-7 !px-2.5 !py-0 !text-[12px] leading-none"
          placeholder="Title"
        />
      </TextField>
      <TextField name="body">
        <Label className="!text-[12px] !font-medium !text-muted">Body</Label>
        <TextArea className="!text-[12px]" placeholder="Markdown" />
      </TextField>
      <LinkFields initiatives={initiatives} projects={projects} />
      <Button className="h-7 text-[12px]" size="sm" type="submit">
        Save document
      </Button>
    </Form>
  );
}

export function UpdateDocumentForm({
  teamSlug,
  teamId,
  documentId,
  title,
  body,
  projects,
  initiatives,
  projectId,
  initiativeId,
  redirectTo,
  lockProjectId,
  lockInitiativeId,
}: {
  teamSlug: string;
  teamId: string;
  documentId: string;
  title: string;
  body: string;
  projects?: LinkOption[];
  initiatives?: LinkOption[];
  projectId?: string | null;
  initiativeId?: string | null;
  redirectTo?: string;
  lockProjectId?: string;
  lockInitiativeId?: string;
}) {
  const [queuedOffline, setQueuedOffline] = useState(false);

  return (
    <Form
      action={async (formData) => {
        // Offline: queue the save instead of failing. The sync engine flushes it when
        // the network returns, and the server three-way merges against baseBody — the
        // same merge an online save gets.
        if (
          isOfflineEnabled() &&
          typeof navigator !== "undefined" &&
          !navigator.onLine
        ) {
          const { queueDocumentSave } =
            await import("@/lib/offline/document-repository");

          await queueDocumentSave({
            teamId,
            documentId,
            title: String(formData.get("title") ?? title),
            body: String(formData.get("body") ?? body),
            baseBody: body,
            projectId:
              (formData.get("projectId") as string | null) || projectId,
            initiativeId:
              (formData.get("initiativeId") as string | null) || initiativeId,
          });
          setQueuedOffline(true);

          return;
        }
        formData.set("teamSlug", teamSlug);
        formData.set("documentId", documentId);
        await updateDocumentAction(formData);
      }}
      className="mt-3 space-y-2"
    >
      {queuedOffline ? (
        <p
          className="rounded-md border border-separator bg-surface px-3 py-2 text-[12px] text-muted"
          role="status"
        >
          Saved offline — it will sync automatically when you are back online.
        </p>
      ) : null}
      {/* The text this edit started from, so the server can merge with a save made meanwhile. */}
      <input name="baseBody" type="hidden" value={body} />
      {redirectTo ? (
        <input name="redirectTo" type="hidden" value={redirectTo} />
      ) : null}
      {lockProjectId ? (
        <input name="projectId" type="hidden" value={lockProjectId} />
      ) : null}
      {lockInitiativeId ? (
        <input name="initiativeId" type="hidden" value={lockInitiativeId} />
      ) : null}
      <TextField isRequired defaultValue={title} name="title">
        <Label className="!text-[12px] !font-medium !text-muted">Title</Label>
        <Input className="!h-7 !min-h-7 !px-2.5 !py-0 !text-[12px] leading-none" />
      </TextField>
      <TextField defaultValue={body} name="body">
        <Label className="!text-[12px] !font-medium !text-muted">Body</Label>
        <TextArea className="!text-[12px]" />
      </TextField>
      {lockProjectId || lockInitiativeId ? null : (
        <LinkFields
          initiativeId={initiativeId}
          initiatives={initiatives}
          projectId={projectId}
          projects={projects}
        />
      )}
      <Button className="h-7 text-[12px]" size="sm" type="submit">
        Update
      </Button>
    </Form>
  );
}
