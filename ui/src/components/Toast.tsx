import { userMessage } from "../lib/api";
import { useQueryClient } from "@tanstack/react-query";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { IconCheck, IconX } from "./Icons";

export type ToastTone = "default" | "success" | "danger" | "warning";

export interface ToastInput {
  title: string;
  description?: string;
  tone?: ToastTone;
  action?: { label: string; onClick: () => void };
  durationMs?: number;
}

interface ToastItem extends ToastInput {
  id: number;
}

interface ToastCtx {
  toast: (input: ToastInput) => void;
}

const ToastContext = createContext<ToastCtx>({ toast: () => {} });

export function useToast() {
  return useContext(ToastContext);
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextId = useRef(1);
  const timers = useRef<Map<number, number>>(new Map());

  const dismiss = useCallback((id: number) => {
    const t = timers.current.get(id);
    if (t) {
      window.clearTimeout(t);
      timers.current.delete(id);
    }
    setItems((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const toast = useCallback(
    (input: ToastInput) => {
      const id = nextId.current++;
      setItems((prev) => [...prev.slice(-3), { ...input, id }]);
      const duration = input.durationMs ?? (input.action ? 5000 : 3200);
      const timer = window.setTimeout(() => dismiss(id), duration);
      timers.current.set(id, timer);
    },
    [dismiss],
  );

  const client = useQueryClient();
  useEffect(
    () =>
      client.getMutationCache().subscribe((event) => {
        if (
          event.type === "updated" &&
          event.action.type === "error" &&
          !event.mutation.options.onError
        ) {
          toast({
            title: "Changes couldn’t be saved",
            description: userMessage(event.action.error),
            tone: "danger",
          });
        }
      }),
    [client, toast],
  );

  useEffect(() => {
    const activeTimers = timers.current;
    return () => {
      activeTimers.forEach((t) => window.clearTimeout(t));
      activeTimers.clear();
    };
  }, []);

  return (
    <ToastContext.Provider value={{ toast }}>
      {children}
      <div
        aria-live="polite"
        className="pointer-events-none fixed right-4 bottom-4 z-[80] flex w-[calc(100%-2rem)] max-w-sm flex-col gap-2"
        role="region"
      >
        {items.map((item) => {
          const toneRing =
            item.tone === "success"
              ? "border-success/35"
              : item.tone === "danger"
                ? "border-danger/35"
                : item.tone === "warning"
                  ? "border-warning/35"
                  : "border-separator";
          const iconWrap =
            item.tone === "success"
              ? "bg-success-soft text-success-soft-foreground"
              : item.tone === "danger"
                ? "bg-danger-soft text-danger-soft-foreground"
                : item.tone === "warning"
                  ? "bg-warning-soft text-warning-soft-foreground"
                  : "bg-accent-soft text-accent-soft-foreground";

          return (
            <div
              key={item.id}
              className={`pointer-events-auto animate-verk-rise flex items-start gap-2.5 rounded-xl border ${toneRing} bg-overlay p-3 shadow-dialog`}
            >
              <span
                aria-hidden="true"
                className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${iconWrap}`}
              >
                {item.tone === "danger" ? <IconX size={11} /> : <IconCheck size={11} />}
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-[12px] font-medium text-foreground">{item.title}</div>
                {item.description && (
                  <div className="mt-0.5 text-[12px] text-muted">{item.description}</div>
                )}
              </div>
              {item.action && (
                <button
                  className="shrink-0 rounded-md border border-separator bg-surface px-2 py-1 text-[11px] font-medium text-foreground transition-colors hover:bg-default"
                  onClick={() => {
                    item.action?.onClick();
                    dismiss(item.id);
                  }}
                  type="button"
                >
                  {item.action.label}
                </button>
              )}
              <button
                aria-label="Dismiss notification"
                className="shrink-0 rounded-md p-0.5 text-muted transition-colors hover:bg-default hover:text-foreground"
                onClick={() => dismiss(item.id)}
                type="button"
              >
                <IconX size={12} />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

// Use for standalone form actions outside the mutation cache.
export function useReportError() {
  const { toast } = useToast();
  return (error: unknown) =>
    toast({
      title: "Couldn’t complete this action",
      description: userMessage(error),
      tone: "danger",
    });
}
