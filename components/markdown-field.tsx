"use client";

import { Label, TextArea, TextField } from "@heroui/react";
import { useRef } from "react";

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
}: {
  name: string;
  defaultValue?: string;
  readOnly?: boolean;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);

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
          id={`${name}-label`}
        >
          Description
        </Label>
        {!readOnly ? (
          <div
            aria-label="Formatting"
            className="flex items-center gap-0.5"
            role="group"
          >
            {FORMAT_ACTIONS.map((action) => (
              <button
                key={action.id}
                className="inline-flex h-7 items-center rounded-md px-2 text-[12px] font-medium text-muted transition-colors hover:bg-default/60 hover:text-foreground"
                title={action.title}
                type="button"
                onClick={() => insert(action.before, action.after)}
              >
                {action.label}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      <TextField
        fullWidth
        aria-labelledby={`${name}-label`}
        defaultValue={defaultValue}
        isReadOnly={readOnly}
        name={name}
      >
        <TextArea ref={ref} fullWidth className="!text-[13px]" rows={5} />
      </TextField>
    </div>
  );
}
