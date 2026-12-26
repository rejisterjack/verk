import { createPortal } from "react-dom";
import { useState } from "react";
import { IconPlus } from "./Icons";
import { useId, type ReactNode } from "react";
import { IconX } from "./Icons";
import { Button } from "./UI";
import { useModalFocus } from "./useModalFocus";

export function Dialog({
  title,
  children,
  onClose,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
}) {
  const heading = useId();
  const ref = useModalFocus(true, onClose);
  return createPortal(
    <div
      ref={ref}
      role="dialog"
      aria-modal="true"
      aria-labelledby={heading}
      className="fixed inset-x-0 top-[var(--titlebar-h)] bottom-0 z-50 flex items-start justify-center bg-foreground/20 px-4 pt-[14dvh] backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section className="animate-verk-rise verk-scroll-thin max-h-[78dvh] w-full max-w-lg overflow-y-auto rounded-xl border border-separator bg-overlay p-5 shadow-dialog">
        <div className="mb-4 flex items-center justify-between">
          <h2 id={heading} className="text-[16px] font-semibold">
            {title}
          </h2>
          <Button variant="ghost" aria-label="Close" onClick={onClose}>
            <IconX size={15} />
          </Button>
        </div>
        {children}
      </section>
    </div>,
    document.body,
  );
}

export function CreateDialog({
  title,
  submit,
  pending,
  onCreate,
  children,
}: {
  title: string;
  submit: string;
  pending: boolean;
  onCreate: () => Promise<unknown>;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="primary" onClick={() => setOpen(true)}>
        <IconPlus size={14} />
        {title}
      </Button>
      {open && (
        <Dialog title={title} onClose={() => setOpen(false)}>
          <form
            className="creation-form"
            onSubmit={async (event) => {
              event.preventDefault();
              if (pending) return;
              try {
                await onCreate();
                setOpen(false);
              } catch {
                // The mutation cache reports errors. Leave the form open for retry.
              }
            }}
          >
            {children}
            <div className="flex justify-end gap-2 pt-2">
              <Button onClick={() => setOpen(false)} variant="ghost">
                Cancel
              </Button>
              <Button loading={pending} type="submit" variant="primary">
                {submit}
              </Button>
            </div>
          </form>
        </Dialog>
      )}
    </>
  );
}