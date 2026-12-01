"use client";

import { Form, Input, Label, TextArea, TextField } from "@heroui/react";

import { SubmitButton as Button } from "@/components/submit-button";
import { SelectField } from "@/components/ui/select-field";
import {
  createDocumentAction,
  updateDocumentAction,
} from "@/lib/actions/documents";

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
        <Label>Title</Label>
        <Input placeholder="Title" />
      </TextField>
      <TextField name="body">
        <Label>Body</Label>
        <TextArea placeholder="Markdown" />
      </TextField>
      <LinkFields initiatives={initiatives} projects={projects} />
      <Button type="submit">Save document</Button>
    </Form>
  );
}

export function UpdateDocumentForm({
  teamSlug,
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
  return (
    <Form
      action={async (formData) => {
        formData.set("teamSlug", teamSlug);
        formData.set("documentId", documentId);
        await updateDocumentAction(formData);
      }}
      className="mt-3 space-y-2"
    >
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
        <Label>Title</Label>
        <Input />
      </TextField>
      <TextField defaultValue={body} name="body">
        <Label>Body</Label>
        <TextArea />
      </TextField>
      {lockProjectId || lockInitiativeId ? null : (
        <LinkFields
          initiativeId={initiativeId}
          initiatives={initiatives}
          projectId={projectId}
          projects={projects}
        />
      )}
      <Button size="sm" type="submit">
        Update
      </Button>
    </Form>
  );
}
