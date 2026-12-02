"use client";

import { Button, Input, Label, TextField } from "@heroui/react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import {
  setProjectDatesAction,
  shiftProjectAction,
} from "@/lib/actions/roadmap";

const smallButton = "h-7 px-2 text-[11px]";
const dateClass = "!h-7 !min-h-7 !px-2 !py-0 !text-[11px] leading-none";

/** Move a project on the roadmap: nudge both dates by a week, or edit them. Hidden for guests. */
export function RoadmapReschedule({
  teamSlug,
  projectId,
  start,
  target,
}: {
  teamSlug: string;
  projectId: string;
  /** `YYYY-MM-DD` or empty. */
  start: string;
  target: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [editing, setEditing] = useState(false);
  const [from, setFrom] = useState(start);
  const [to, setTo] = useState(target);
  const [error, setError] = useState<string | null>(null);

  function run(action: () => Promise<{ error?: string; ok?: true }>) {
    setError(null);
    startTransition(async () => {
      const result = await action();

      if (result.error) setError(result.error);
      else {
        setEditing(false);
        router.refresh();
      }
    });
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      {editing ? (
        <>
          <TextField className="w-32" value={from} onChange={setFrom}>
            <Label className="sr-only">Start date</Label>
            <Input className={dateClass} type="date" />
          </TextField>
          <TextField className="w-32" value={to} onChange={setTo}>
            <Label className="sr-only">Target date</Label>
            <Input className={dateClass} type="date" />
          </TextField>
          <Button
            className={smallButton}
            isDisabled={pending}
            size="sm"
            variant="primary"
            onPress={() =>
              run(() => setProjectDatesAction(teamSlug, projectId, from, to))
            }
          >
            Save
          </Button>
          <Button
            className={smallButton}
            size="sm"
            variant="ghost"
            onPress={() => {
              setEditing(false);
              setFrom(start);
              setTo(target);
              setError(null);
            }}
          >
            Cancel
          </Button>
        </>
      ) : (
        <span className="inline-flex items-center gap-1">
          <Button
            aria-label="Move a week earlier"
            className={smallButton}
            isDisabled={pending}
            size="sm"
            variant="secondary"
            onPress={() =>
              run(() => shiftProjectAction(teamSlug, projectId, -7))
            }
          >
            −1w
          </Button>
          <Button
            aria-label="Move a week later"
            className={smallButton}
            isDisabled={pending}
            size="sm"
            variant="secondary"
            onPress={() =>
              run(() => shiftProjectAction(teamSlug, projectId, 7))
            }
          >
            +1w
          </Button>
          <Button
            className={smallButton}
            size="sm"
            variant="outline"
            onPress={() => setEditing(true)}
          >
            Edit dates
          </Button>
        </span>
      )}
      {error ? (
        <span className="text-[11px] text-danger" role="alert">
          {error}
        </span>
      ) : null}
    </span>
  );
}
