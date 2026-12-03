"use client";

import { CheckIcon, SparklesIcon } from "@heroicons/react/24/outline";
import { Button } from "@heroui/react";
import { useState } from "react";

const PRIORITY_LABELS: Record<string, string> = {
  URGENT: "Urgent",
  HIGH: "High",
  MEDIUM: "Medium",
  LOW: "Low",
  NONE: "No priority",
};

export function TriageSuggest({
  suggest,
  apply,
}: {
  suggest: () => Promise<{ priority: string; labels: string[] }>;
  apply: (priority: string, labels: string[]) => Promise<void>;
}) {
  const [preview, setPreview] = useState<{
    priority: string;
    labels: string[];
  } | null>(null);
  const [pending, setPending] = useState(false);
  const [applying, setApplying] = useState(false);

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Button
        className="h-7 px-2 text-[12px] text-muted hover:text-foreground"
        isDisabled={pending || applying}
        size="sm"
        variant="ghost"
        onPress={() => {
          setPending(true);
          void suggest()
            .then(setPreview)
            .catch(() => undefined)
            .finally(() => setPending(false));
        }}
      >
        <SparklesIcon className="mr-1 size-3.5 text-accent" />
        <span>{pending ? "Thinking…" : "Suggest"}</span>
      </Button>
      {preview ? (
        <div className="inline-flex items-center gap-1.5 rounded-full border border-accent/30 bg-accent/10 py-0.5 pl-2.5 pr-1 text-[11px] font-medium text-foreground">
          <span>
            {PRIORITY_LABELS[preview.priority] ?? preview.priority}
            {preview.labels.length ? ` · ${preview.labels.join(", ")}` : ""}
          </span>
          <Button
            className="h-5 min-w-0 px-2 text-[11px]"
            isDisabled={applying}
            size="sm"
            variant="primary"
            onPress={() => {
              setApplying(true);
              void apply(preview.priority, preview.labels).finally(() =>
                setApplying(false),
              );
            }}
          >
            <CheckIcon className="mr-0.5 size-3" />
            Apply
          </Button>
        </div>
      ) : null}
    </div>
  );
}
