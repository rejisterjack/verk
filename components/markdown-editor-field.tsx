"use client";

import type { Editor } from "@tiptap/core";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";

import { KNOWLEDGE_BODY_STYLES } from "@/lib/knowledge/body-styles";

const RichMarkdownEditor = dynamic(
  () =>
    import("@/components/rich-markdown-editor").then(
      (mod) => mod.RichMarkdownEditor,
    ),
  { ssr: false },
);

export type MarkdownEditorFieldProps = {
  /** The form field: a hidden textarea under this name carries the Markdown. */
  name: string;
  defaultValue?: string;
  /** The Markdown the parent holds now (a template, a resumed draft); adopted when it changes. */
  value?: string | null;
  onChange?: (markdown: string) => void;
  ariaLabel?: string;
  placeholder?: string;
  minHeightClassName?: string;
  isReadOnly?: boolean;
  /** A line under the toolbar: an upload in progress, a refusal… */
  feedback?: string;
  /** Pasted or dropped pictures. Insert them inline; return true when handled. */
  onImageFiles?: (
    files: File[],
    editor: Editor | null,
  ) => boolean | Promise<boolean>;
};

/**
 * A rich Markdown description inside a plain `<form>`. The editor is the
 * editing surface; a hidden textarea carries the Markdown so `FormData` and
 * the form's change handlers (draft autosave) see every edit exactly as they
 * would from a typed field. Source mode is always at hand: Markdown is
 * canonical, so it is a complete editor on its own.
 */
export function MarkdownEditorField({
  name,
  defaultValue = "",
  value,
  onChange,
  ariaLabel = "Description",
  placeholder,
  minHeightClassName,
  isReadOnly = false,
  feedback,
  onImageFiles,
}: MarkdownEditorFieldProps) {
  const hidden = useRef<HTMLTextAreaElement | null>(null);
  const editor = useRef<Editor | null>(null);
  const [markdown, setMarkdown] = useState(value ?? defaultValue);
  const [mode, setMode] = useState<"write" | "source">("write");
  const current = value ?? markdown;

  function commit(next: string) {
    setMarkdown(next);
    if (hidden.current && hidden.current.value !== next) {
      hidden.current.value = next;
      // The form's change handlers (draft autosave) listen for native events.
      hidden.current.dispatchEvent(
        new Event("input", { bubbles: true, cancelable: false }),
      );
      hidden.current.dispatchEvent(
        new Event("change", { bubbles: true, cancelable: false }),
      );
    }
    onChange?.(next);
  }

  // The hidden field follows an external change (a template applied, a draft resumed).
  useEffect(() => {
    if (hidden.current && hidden.current.value !== current)
      hidden.current.value = current;
  }, [current]);

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex items-center justify-end gap-1">
        <div
          aria-label="Description mode"
          className="flex gap-0.5"
          role="tablist"
        >
          {(["write", "source"] as const).map((option) => (
            <button
              key={option}
              aria-selected={mode === option}
              className={`rounded-md px-2 py-0.5 text-[12px] font-medium capitalize transition-colors ${
                mode === option
                  ? "bg-default text-foreground"
                  : "text-muted hover:bg-default/60 hover:text-foreground"
              }`}
              role="tab"
              type="button"
              onClick={() => setMode(option)}
            >
              {option}
            </button>
          ))}
        </div>
      </div>
      <textarea
        defaultValue={current}
        hidden
        name={name}
        readOnly
        ref={hidden}
        aria-hidden="true"
        tabIndex={-1}
      />
      {mode === "write" ? (
        <div className={KNOWLEDGE_BODY_STYLES}>
          <RichMarkdownEditor
            ariaLabel={ariaLabel}
            feedback={feedback}
            initialMarkdown={current}
            isReadOnly={isReadOnly}
            minHeightClassName={minHeightClassName ?? "min-h-[120px]"}
            onChange={commit}
            onDropFiles={(files) =>
              onImageFiles?.(files, editor.current) ?? false
            }
            onPasteFiles={(files) =>
              onImageFiles?.(files, editor.current) ?? false
            }
            onReady={(instance) => {
              editor.current = instance;
            }}
            placeholder={placeholder}
          />
        </div>
      ) : (
        <textarea
          aria-label={`${ariaLabel} (Markdown source)`}
          className="min-h-[120px] w-full resize-y rounded-lg border border-separator bg-background p-3 font-mono text-[12px] leading-6 text-foreground outline-none focus:border-accent"
          placeholder={placeholder}
          readOnly={isReadOnly}
          spellCheck={false}
          value={current}
          onChange={(event) => commit(event.target.value)}
        />
      )}
    </div>
  );
}
