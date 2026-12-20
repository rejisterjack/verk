"use client";

import { Label, TextArea, TextField } from "@heroui/react";
import { useId, useRef, useState } from "react";

import { MarkdownBody } from "@/components/markdown-body";

/**
 * Quiet formatting actions, matching the app's dense-control language
 * (12px ink, 28px target) and the knowledge editor's toolbar pattern —
 * these wrap the selection in markdown, nothing more.
 */
const FORMAT_ACTIONS = [
  {
    after: "**",
    before: "**",
    id: "bold",
    label: "Bold",
    title: "Wrap in bold (**)",
  },
  {
    after: "",
    before: "\n- ",
    id: "list",
    label: "List",
    title: "Start a bulleted list (- )",
  },
  {
    after: "](https://)",
    before: "[",
    id: "link",
    label: "Link",
    title: "Wrap in a link ([text](url))",
  },
  {
    after: "`",
    before: "`",
    id: "code",
    label: "Code",
    title: "Wrap in inline code (`)",
  },
] as const;

export function MarkdownField({
  name,
  defaultValue,
  readOnly = false,
  label = "Description",
  rows = 5,
  teamSlug,
}: {
  name: string;
  defaultValue?: string;
  readOnly?: boolean;
  label?: string;
  rows?: number;
  /** Lets the preview link issue keys such as ENG-12. */
  teamSlug?: string;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const generatedId = useId();
  const fieldId = `${name}-${generatedId.replace(/:/g, "")}`;
  // Preview renders the text as it stands now; the textarea stays mounted (hidden) so the form
  // still submits it and the edit position is kept.
  const [mode, setMode] = useState<"write" | "preview">("write");
  const [previewText, setPreviewText] = useState(defaultValue ?? "");

  function insert(before: string, after = before) {
    if (readOnly) return;
    const el = ref.current;

    if (!el) return;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const selected = el.value.slice(start, end);

    el.value =
      el.value.slice(0, start) +
      before +
      selected +
      after +
      el.value.slice(end);
    el.focus();
  }

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Label
          className="!text-[12px] !font-medium !text-muted"
          htmlFor={fieldId}
          id={`${name}-label`}
        >
          {label}
        </Label>
        {!readOnly ? (
          <div
            aria-label="Formatting"
            className="flex items-center gap-0.5"
            role="group"
          >
            {(["write", "preview"] as const).map((value) => (
              <button
                key={value}
                aria-pressed={mode === value}
                className={`inline-flex h-7 items-center rounded-md px-2 text-[12px] font-medium capitalize transition-colors ${
                  mode === value
                    ? "bg-default text-foreground"
                    : "text-muted hover:bg-default/60 hover:text-foreground"
                }`}
                type="button"
                onClick={() => {
                  if (value === "preview") {
                    setPreviewText(ref.current?.value ?? "");
                  }
                  setMode(value);
                }}
              >
                {value}
              </button>
            ))}
            <span aria-hidden className="mx-1 h-4 w-px bg-separator" />
            {mode === "write"
              ? FORMAT_ACTIONS.map((action) => (
                  <button
                    key={action.id}
                    className="inline-flex h-7 items-center rounded-md px-2 text-[12px] font-medium text-muted transition-colors hover:bg-default/60 hover:text-foreground"
                    title={action.title}
                    type="button"
                    onClick={() => insert(action.before, action.after)}
                  >
                    {action.label}
                  </button>
                ))
              : null}
          </div>
        ) : null}
      </div>
      {mode === "preview" ? (
        <div className="min-h-28 rounded-md border border-separator bg-surface/40 px-3 py-2">
          <MarkdownBody teamSlug={teamSlug} text={previewText} />
        </div>
      ) : null}
      <div className={mode === "preview" ? "hidden" : undefined}>
        <TextField
          fullWidth
          aria-labelledby={`${name}-label`}
          defaultValue={defaultValue}
          isReadOnly={readOnly}
          name={name}
        >
          <TextArea
            ref={ref}
            fullWidth
            className="!text-[13px]"
            id={fieldId}
            rows={rows}
          />
        </TextField>
      </div>
    </div>
  );
}
