"use client";

import { CheckIcon, ClipboardDocumentIcon } from "@heroicons/react/24/outline";
import { Button } from "@heroui/react";
import { useState } from "react";

export function DocsCodeBlock({
  code,
  label,
}: {
  code: string;
  label?: string;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="overflow-hidden rounded-lg border border-separator bg-surface">
      <div className="flex items-center justify-between border-b border-separator/80 bg-surface px-3.5 py-1.5">
        <span className="font-mono text-[11px] font-medium text-muted">
          {label ?? "Snippet"}
        </span>
        <Button
          className="h-7 items-center gap-1 px-2.5 font-mono text-xs text-muted hover:bg-default hover:text-foreground"
          size="sm"
          variant="ghost"
          onPress={handleCopy}
        >
          {copied ? (
            <>
              <CheckIcon className="h-3.5 w-3.5 text-success" />
              <span className="text-success">Copied</span>
            </>
          ) : (
            <>
              <ClipboardDocumentIcon className="h-3.5 w-3.5" />
              <span>Copy</span>
            </>
          )}
        </Button>
      </div>
      <pre className="overflow-x-auto bg-background/60 p-4 font-mono text-[13px] leading-relaxed text-foreground">
        {code}
      </pre>
    </div>
  );
}
