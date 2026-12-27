import { useSyncExternalStore } from "react";

const storageKey = "verk.keyboard-layout";
const changed = "verk:keyboard-layout";
export const layouts = {
  classic: {
    label: "Classic",
    prefix: "g",
    next: "j",
    previous: "k",
    create: "c",
    select: "x",
    accept: "a",
    snooze: "s",
    decline: "d",
  },
  arrows: {
    label: "Arrow keys",
    prefix: "v",
    next: "arrowdown",
    previous: "arrowup",
    create: "n",
    select: "x",
    accept: "a",
    snooze: "s",
    decline: "d",
  },
} as const;
export type LayoutName = keyof typeof layouts;
export type KeyMap = (typeof layouts)[LayoutName];
let session: LayoutName = "classic";
function getLayout(): LayoutName {
  try {
    return localStorage.getItem(storageKey) === "arrows" ? "arrows" : session;
  } catch {
    return session;
  }
}
function subscribe(update: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === storageKey || !event.key) {
      session = "classic";
      update();
    }
  };
  window.addEventListener(changed, update);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(changed, update);
    window.removeEventListener("storage", onStorage);
  };
}
export function useKeyMap() {
  const name = useSyncExternalStore(subscribe, getLayout, () => "classic" as const);
  return { name, keys: layouts[name] };
}
export function changeLayout(name: LayoutName) {
  session = name;
  try {
    localStorage.setItem(storageKey, name);
  } catch {
    /* Keep this window's selection. */
  }
  window.dispatchEvent(new Event(changed));
}
export function keyLabel(key: string) {
  return key === "arrowdown" ? "↓" : key === "arrowup" ? "↑" : key.toUpperCase();
}
export function navShortcut(raw: string, keys: KeyMap) {
  return raw.replace(/^G /, keyLabel(keys.prefix) + " ");
}
export function editing(target: EventTarget | null) {
  return (
    target instanceof Element &&
    !!target.closest(
      "input,textarea,select,[contenteditable]:not([contenteditable=false]),[role=textbox],[role=combobox]",
    )
  );
}
export function canUseShortcuts(e: KeyboardEvent) {
  return (
    !e.defaultPrevented &&
    !e.isComposing &&
    !e.metaKey &&
    !e.ctrlKey &&
    !e.altKey &&
    (!e.shiftKey || e.key === "?") &&
    !editing(e.target) &&
    !document.querySelector('[aria-modal="true"]')
  );
}
