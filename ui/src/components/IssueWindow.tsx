import { useEffect, useRef, useState, type ReactNode } from "react";

// The scroll containers for list rows and board cards are different. Observe
// against the clipped viewport and retain the last measured height offscreen.
export function IssueWindow({
  children,
  pinned,
  label,
  card = false,
}: {
  children: ReactNode;
  pinned: boolean;
  label: string;
  card?: boolean;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(typeof IntersectionObserver === "undefined");
  const [focused, setFocused] = useState(false);
  const height = useRef<string | number>(card ? 116 : "var(--row-h)");
  useEffect(() => {
    const el = host.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry) setNear(entry.isIntersecting);
      },
      { rootMargin: "320px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const show = near || pinned || focused;
  useEffect(() => {
    const el = host.current;
    if (!el || !show || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry?.contentRect.height) height.current = entry.contentRect.height;
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [show]);
  return (
    <div
      ref={host}
      onFocusCapture={(e) => {
        setFocused(true);
        if (e.target === host.current)
          requestAnimationFrame(() =>
            host.current?.querySelector<HTMLElement>("button:not(:disabled),input:not(:disabled)")?.focus(),
          );
      }}
      onBlurCapture={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocused(false);
      }}
      tabIndex={show ? undefined : 0}
      aria-label={show ? undefined : label}
      style={show ? undefined : { height: height.current }}
    >
      {show ? children : null}
    </div>
  );
}
