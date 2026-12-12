"use client";

/**
 * The only interactive part of the print view: the print dialog (Save as PDF is
 * a destination there) and the way out. The page body opens the dialog itself
 * once it is mounted — never before, so a PDF never prints an empty body. The
 * bar itself never prints.
 */
export function PrintControls({
  print,
  close,
}: {
  print: string;
  close: string;
}) {
  return (
    <div className="verk-print-bar sticky top-0 z-10 flex items-center justify-end gap-2 border-b border-separator bg-surface px-4 py-2">
      <button
        className="rounded-md bg-accent px-3 py-1.5 text-[12px] font-medium text-accent-foreground hover:opacity-90"
        type="button"
        onClick={() => window.print()}
      >
        {print}
      </button>
      <button
        className="rounded-md border border-separator bg-background px-3 py-1.5 text-[12px] font-medium text-foreground hover:bg-default"
        type="button"
        onClick={() => window.close()}
      >
        {close}
      </button>
    </div>
  );
}
