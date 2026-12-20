"use client";

import { PlusIcon, XMarkIcon } from "@heroicons/react/24/outline";
import { Button } from "@heroui/react";
import { useState } from "react";

import { CreateDocumentForm } from "@/components/docs-forms";

type LinkOption = { id: string; name: string };

/** Linear-style toggleable "+ New document" composer keeping the Documents index calm. */
export function DocsCreatePanel({
  teamSlug,
  projects,
  initiatives,
}: {
  teamSlug: string;
  projects: LinkOption[];
  initiatives: LinkOption[];
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button
        className="h-7 gap-1 rounded-md text-[12px]"
        size="sm"
        variant={open ? "secondary" : "primary"}
        onPress={() => setOpen((v) => !v)}
      >
        {open ? (
          <XMarkIcon className="size-3.5" />
        ) : (
          <PlusIcon className="size-3.5" />
        )}
        <span>{open ? "Close" : "New document"}</span>
      </Button>

      {open ? (
        <div
          aria-label="New document"
          className="fixed inset-0 z-50 flex items-center justify-center bg-foreground/25 p-4 backdrop-blur-sm"
          role="dialog"
        >
          <div className="w-full max-w-2xl rounded-xl border border-separator bg-overlay p-5 shadow-dialog">
            <div className="mb-3 flex items-center justify-between gap-2">
              <div>
                <h2 className="text-[14px] font-semibold text-foreground">
                  New document
                </h2>
                <p className="text-[12px] text-muted">
                  Write in Markdown and optionally link to a project or
                  initiative.
                </p>
              </div>
              <Button
                isIconOnly
                aria-label="Close new document dialog"
                className="size-7 rounded-md text-muted hover:text-foreground"
                size="sm"
                variant="ghost"
                onPress={() => setOpen(false)}
              >
                <XMarkIcon className="size-4" />
              </Button>
            </div>
            <CreateDocumentForm
              initiatives={initiatives}
              projects={projects}
              teamSlug={teamSlug}
            />
          </div>
        </div>
      ) : null}
    </>
  );
}
