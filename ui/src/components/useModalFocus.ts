import { useLayoutEffect, useRef } from "react";

const stack: HTMLElement[] = [];
const inerted = new Set<HTMLElement>();

function syncBackground() {
  for (const element of inerted) element.inert = false;
  inerted.clear();
  let child = stack.at(-1);
  while (child && child !== document.body && child.parentElement) {
    for (const sibling of child.parentElement.children) {
      if (
        sibling !== child &&
        sibling instanceof HTMLElement &&
        !sibling.inert &&
        !sibling.matches("script,style,link,[aria-live]")
      ) {
        sibling.inert = true;
        inerted.add(sibling);
      }
    }
    child = child.parentElement;
  }
}

export function useModalFocus(open: boolean, dismiss: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(dismiss);
  close.current = dismiss;
  useLayoutEffect(() => {
    const root = ref.current;
    if (!open || !root) return;
    const previous = document.activeElement;
    stack.push(root);
    syncBackground();
    const active = () => stack.at(-1) === root && root.isConnected;
    root.tabIndex = -1;
    const controls = () =>
      Array.from(
        root.querySelectorAll<HTMLElement>(
          'button, a[href], input, textarea, select, [tabindex], [contenteditable="true"]',
        ),
      ).filter(
        (el) =>
          el.tabIndex >= 0 &&
          !el.matches(":disabled") &&
          !el.closest("[inert]") &&
          el.getClientRects().length &&
          getComputedStyle(el).visibility !== "hidden",
      );

    const recoverFocus = () => {
      if (!active()) return;
      const current = document.activeElement;
      if (
        current &&
        root.contains(current) &&
        !current.matches(":disabled") &&
        current.getClientRects().length
      )
        return;
      const items = controls();
      (items.find((el) => el.hasAttribute("data-initial-focus")) ?? items[0] ?? root).focus({
        preventScroll: true,
      });
    };
    recoverFocus();
    // An async save can remove or disable the focused button without a focusin event.
    const observer = new MutationObserver(recoverFocus);
    observer.observe(root, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["disabled", "hidden", "inert"],
    });
    const handle = (event: KeyboardEvent) => {
      if (!active() || event.isComposing || event.defaultPrevented) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close.current();
      } else if (event.key === "Tab") {
        const items = controls();
        const index = items.findIndex((el) => el === document.activeElement);
        if (index < 0 || (event.shiftKey ? index === 0 : index === items.length - 1)) {
          event.preventDefault();
          ((event.shiftKey ? items.at(-1) : items[0]) ?? root).focus();
        }
      }
    };
    document.addEventListener("focusin", recoverFocus, true);
    document.addEventListener("keydown", handle, true);
    return () => {
      observer.disconnect();
      document.removeEventListener("keydown", handle, true);
      document.removeEventListener("focusin", recoverFocus, true);
      const top = stack.at(-1) === root;
      stack.splice(stack.indexOf(root), 1);
      syncBackground();
      if (top && previous instanceof HTMLElement && previous.isConnected)
        previous.focus({ preventScroll: true });
    };
  }, [open]);
  return ref;
}
