import NextLink from "next/link";

/**
 * Sticky header for workspace knowledge pages. The /w surface renders its own chrome
 * (no shared layout), matching the workspace admin page pattern.
 */
export function KnowledgeHeader({
  workspaceName,
  workspaceSlug,
  backHref,
  backLabel,
}: {
  workspaceName: string;
  workspaceSlug: string;
  backHref: string;
  backLabel: string;
}) {
  return (
    <header className="sticky top-0 z-20 border-b border-separator bg-background/95 backdrop-blur-md">
      <div className="mx-auto flex h-12 max-w-5xl items-center justify-between gap-4 px-4 md:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <NextLink
            className="inline-flex h-7 shrink-0 items-center rounded-md border border-separator bg-surface px-2.5 text-[12px] font-medium text-foreground transition-colors hover:bg-default"
            href={backHref}
          >
            {backLabel}
          </NextLink>
          <span className="hidden h-4 w-px bg-separator sm:block" />
          <NextLink
            className="hidden min-h-6 items-center truncate text-[13px] font-semibold tracking-tight text-foreground hover:text-accent sm:inline-flex"
            href={`/w/${workspaceSlug}/knowledge`}
          >
            {workspaceName} · Knowledge
          </NextLink>
        </div>
        <NextLink
          className="inline-flex h-7 shrink-0 items-center rounded-md border border-separator bg-surface px-2.5 text-[12px] font-medium text-foreground transition-colors hover:bg-default"
          href={`/w/${workspaceSlug}`}
        >
          Workspace
        </NextLink>
      </div>
    </header>
  );
}
