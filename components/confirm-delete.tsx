"use client";

import { Button } from "@heroui/react";
import { useEffect, useRef, useState } from "react";
import { useFormStatus } from "react-dom";

type ConfirmDeleteProps = {
  /** Question shown once armed, e.g. "Delete cycle?" */
  prompt: string;
  /** Text of the first button. */
  label?: string;
  confirmLabel?: string;
  /** Submit the surrounding form instead of calling `onConfirm`. */
  submit?: boolean;
  onConfirm?: () => unknown;
  /** Class for the first button only; the armed box keeps its own sizing. */
  triggerClassName?: string;
  variant?: "danger" | "danger-soft" | "ghost";
  size?: "sm" | "md";
  isDisabled?: boolean;
};

/**
 * Two-step confirmation for destructive actions. The first press only arms it;
 * a second, deliberate press runs the action, and Keep or Escape backs out.
 * Focus moves to Keep on purpose, so a repeated Enter never confirms by accident.
 * Use this instead of window.confirm so the prompt is styled, accessible and
 * testable.
 */
export function ConfirmDelete({
  prompt,
  label = "Delete",
  confirmLabel = "Confirm",
  submit = false,
  onConfirm,
  triggerClassName,
  variant = "danger",
  size = "sm",
  isDisabled = false,
}: ConfirmDeleteProps) {
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  // In submit mode the surrounding <form> runs the action, so its pending state
  // is what shows progress on a slow delete.
  const { pending: formPending } = useFormStatus();
  const working = busy || (submit && formPending);
  const keepRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!armed) return;
    keepRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setArmed(false);
    };

    window.addEventListener("keydown", onKey);

    return () => window.removeEventListener("keydown", onKey);
  }, [armed]);

  if (!armed) {
    return (
      <Button
        className={triggerClassName}
        isDisabled={isDisabled}
        size={size}
        type="button"
        variant={variant}
        onPress={() => setArmed(true)}
      >
        {label}
      </Button>
    );
  }

  return (
    <div
      aria-label={prompt}
      className="flex flex-wrap items-center gap-1.5 rounded-md border border-danger/40 bg-danger-soft px-2 py-1"
      role="group"
    >
      <span
        aria-live="polite"
        className="text-[12px] font-medium text-danger-soft-foreground"
      >
        {prompt}
      </span>
      <Button
        isDisabled={working}
        size={size}
        type={submit ? "submit" : "button"}
        variant="danger"
        onPress={() => {
          if (submit) return;
          setBusy(true);
          try {
            void Promise.resolve(onConfirm?.()).finally(() => setBusy(false));
          } catch {
            setBusy(false);
          }
        }}
      >
        {working ? "Working…" : confirmLabel}
      </Button>
      <Button
        ref={keepRef}
        isDisabled={working}
        size={size}
        type="button"
        variant="ghost"
        onPress={() => setArmed(false)}
      >
        Keep
      </Button>
    </div>
  );
}
