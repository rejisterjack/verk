import { useLayoutEffect, useRef } from "react";

export function useModalFocus(open: boolean, dismiss: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(dismiss);
  close.current = dismiss;
  useLayoutEffect(() => {
    const root = ref.current;
    if (!open || !root) return;
    const previous = document.activeElement;
    const controls = () =>
      Array.from(
        root.querySelectorAll<HTMLElement>(
          'button:enabled, a[href], input:enabled, textarea:enabled, select:enabled, [tabindex="0"]',
        ),
      ).filter((el) => el.getClientRects().length);
    (root.querySelector<HTMLElement>("[data-initial-focus]") ?? controls()[0])?.focus();
    const handle = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close.current();
      } else if (event.key === "Tab") {
        const items = controls();
        const first = items[0],
          last = items.at(-1);
        if (event.shiftKey ? document.activeElement === first : document.activeElement === last) {
          event.preventDefault();
          (event.shiftKey ? last : first)?.focus();
        }
      }
    };
    root.addEventListener("keydown", handle);
    return () => {
      root.removeEventListener("keydown", handle);
      if (previous instanceof HTMLElement) previous.focus({ preventScroll: true });
    };
  }, [open]);
  return ref;
}
