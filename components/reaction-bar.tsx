"use client";

import { Button, Input } from "@heroui/react";
import { useEffect, useState } from "react";

import {
  groupReactions,
  isValidEmoji,
  PICKER_EMOJIS,
  QUICK_REACTIONS,
  type ReactionRow,
} from "@/lib/reactions";

/**
 * The reactions on one comment: a pill per emoji already used (click to add or remove yours),
 * and a "+" button that opens a picker with common emoji and a field for any other emoji.
 */
export function ReactionBar({
  reactions,
  currentUserId,
  onToggle,
  disabled = false,
}: {
  reactions: ReactionRow[];
  currentUserId?: string;
  onToggle: (emoji: string) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [custom, setCustom] = useState("");
  const groups = groupReactions(reactions, currentUserId);
  const customValid = isValidEmoji(custom.trim());

  // Escape closes the picker from anywhere on the page.
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };

    document.addEventListener("keydown", onKey);

    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  function pick(emoji: string) {
    onToggle(emoji);
    setOpen(false);
    setCustom("");
  }

  // With no reactions yet, offer the five common ones inline so reacting is one click.
  const quick = groups.length
    ? []
    : QUICK_REACTIONS.map((emoji) => ({ emoji, count: 0, mine: false }));

  return (
    <div className="relative mt-2 flex flex-wrap items-center gap-1">
      {[...groups, ...quick].map(({ emoji, count, mine }) => (
        <Button
          key={emoji}
          aria-label={`${emoji}${count ? ` ${count}` : ""}${mine ? ", you reacted" : ""}`}
          aria-pressed={mine}
          className={`h-auto rounded-full border px-2 py-0.5 text-xs ${mine ? "border-accent bg-accent/10" : "border-separator"}`}
          isDisabled={disabled}
          size="sm"
          variant="ghost"
          onPress={() => onToggle(emoji)}
        >
          {emoji}
          {count > 0 ? <span className="ml-1 text-muted">{count}</span> : null}
        </Button>
      ))}
      <Button
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label="Add reaction"
        className="h-auto rounded-full border border-dashed border-separator px-2 py-0.5 text-xs text-muted hover:text-foreground"
        isDisabled={disabled}
        size="sm"
        variant="ghost"
        onPress={() => setOpen((value) => !value)}
      >
        +
      </Button>
      {open ? (
        <div
          aria-label="Pick an emoji"
          className="absolute left-0 top-full z-20 mt-1 w-64 rounded-lg border border-separator bg-surface p-2 shadow-lg"
          role="dialog"
        >
          <div className="grid grid-cols-8 gap-1">
            {PICKER_EMOJIS.map((emoji) => (
              <Button
                key={emoji}
                isIconOnly
                aria-label={emoji}
                className="h-7 w-7 min-w-0 text-base"
                size="sm"
                variant="ghost"
                onPress={() => pick(emoji)}
              >
                {emoji}
              </Button>
            ))}
          </div>
          <form
            className="mt-2 flex gap-1 border-t border-separator pt-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (customValid) pick(custom.trim());
            }}
          >
            <Input
              aria-label="Any emoji"
              className="!h-7 !min-h-7 min-w-0 flex-1 !px-2 !py-0 !text-xs leading-none"
              maxLength={16}
              placeholder="Paste any emoji"
              value={custom}
              onChange={(event) => setCustom(event.target.value)}
            />
            <Button
              isDisabled={!customValid}
              size="sm"
              type="submit"
              variant="outline"
            >
              Add
            </Button>
          </form>
        </div>
      ) : null}
    </div>
  );
}
