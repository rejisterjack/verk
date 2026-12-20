"use client";

import {
  Button,
  Checkbox,
  ColorArea,
  ColorPicker,
  ColorSlider,
  ColorSwatch,
  Input,
  Label,
  TextField,
} from "@heroui/react";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";

import { SelectField } from "@/components/ui/select-field";
import {
  addStatusAction,
  setDefaultStatusAction,
  deleteStatusAction,
  reorderStatusesAction,
  updateStatusAction,
} from "@/lib/actions/workflow";
import { TYPE_LABELS, WORKFLOW_TYPES } from "@/lib/workflow";

const REQUIRED_FIELDS = [
  "assignee",
  "estimate",
  "dueDate",
  "startDate",
  "project",
  "cycle",
] as const;

type Row = {
  id: string;
  name: string;
  key: string;
  isDefault: boolean;
  type: (typeof WORKFLOW_TYPES)[number] | "triage" | "duplicate";
  color: string;
  count: number;
  requiredFields: string[];
};

const compactInput = "!h-8 !min-h-8 !px-2.5 !py-0 !text-sm leading-none";

/**
 * The color controls shared by the add form and each status row. `onChange` mirrors every
 * drag; `onCommit` fires once, a moment after the color stops changing, so the server is
 * not written to on every pointer move.
 */
function StatusColorPicker({
  ariaLabel,
  defaultValue,
  onChange,
  onCommit,
  value,
}: {
  ariaLabel: string;
  defaultValue?: string;
  value?: string;
  onChange?: (hex: string) => void;
  onCommit?: (hex: string) => void;
}) {
  // Commit mode keeps its own color so the swatch follows the drag before the save.
  const [draft, setDraft] = useState(defaultValue ?? "#6366f1");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const live = value ?? draft ?? defaultValue;

  return (
    <ColorPicker
      defaultValue={defaultValue}
      value={live}
      onChange={(next) => {
        const hex = next.toString("hex");

        setDraft(hex);
        onChange?.(hex);
        if (onCommit) {
          if (timer.current) clearTimeout(timer.current);
          timer.current = setTimeout(() => onCommit(hex), 600);
        }
      }}
    >
      <ColorPicker.Trigger>
        <ColorSwatch />
        <Label className="sr-only">{ariaLabel}</Label>
      </ColorPicker.Trigger>
      <ColorPicker.Popover>
        <ColorArea
          aria-label="Color area"
          className="max-w-full"
          colorSpace="hsb"
          xChannel="saturation"
          yChannel="brightness"
        >
          <ColorArea.Thumb />
        </ColorArea>
        <ColorSlider channel="hue" className="gap-1 px-1" colorSpace="hsb">
          <Label>Hue</Label>
          <ColorSlider.Output className="text-muted" />
          <ColorSlider.Track>
            <ColorSlider.Thumb />
          </ColorSlider.Track>
        </ColorSlider>
      </ColorPicker.Popover>
    </ColorPicker>
  );
}

/** Move `id` one step within the list (swap with its neighbour), keeping types grouped. */
function moved(rows: Row[], id: string, dir: -1 | 1): string[] | null {
  const from = rows.findIndex((row) => row.id === id);
  const to = from + dir;

  if (from < 0 || to < 0 || to >= rows.length) return null;
  // Grouped by type: a status can only swap with a neighbour of the same type.
  if (rows[to]!.type !== rows[from]!.type) return null;
  const next = rows.map((row) => row.id);

  [next[from], next[to]] = [next[to]!, next[from]!];

  return next;
}

export function WorkflowEditor({
  teamSlug,
  statuses,
}: {
  teamSlug: string;
  statuses: Row[];
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [type, setType] = useState<Row["type"]>("started");
  const [color, setColor] = useState("#6366f1");
  const [deleting, setDeleting] = useState<string | null>(null);
  const [moveTo, setMoveTo] = useState<string>("");

  function act(work: () => Promise<{ ok: true } | { error: string }>) {
    setError(null);
    start(async () => {
      const result = await work();

      if ("error" in result) setError(result.error);
      else router.refresh();
    });
  }

  const sameTypeTargets = (row: Row) =>
    statuses.filter(
      (s) =>
        s.type === row.type &&
        s.id !== row.id &&
        s.key !== "duplicate" &&
        s.key !== "triage",
    );

  return (
    <div className="space-y-6">
      {error ? (
        <p
          className="rounded-md border border-danger/40 bg-danger-soft px-3 py-2 text-sm text-danger-soft-foreground"
          role="alert"
        >
          {error}
        </p>
      ) : null}

      <form
        className="flex flex-wrap items-end gap-3 rounded-xl border border-separator bg-overlay p-4 shadow-sm"
        onSubmit={(event) => {
          event.preventDefault();
          if (!name.trim()) return;
          act(async () => {
            const result = await addStatusAction(teamSlug, {
              name,
              type,
              color,
            });

            if ("ok" in result) setName("");

            return result;
          });
        }}
      >
        <TextField className="min-w-44 flex-1" value={name} onChange={setName}>
          <Label className="!text-[12px] !font-medium !text-muted">Name</Label>
          <Input
            className={compactInput}
            maxLength={40}
            placeholder="In review"
          />
        </TextField>
        <SelectField
          className="w-40"
          fullWidth={false}
          label="Type"
          options={WORKFLOW_TYPES.map((t) => ({
            id: t,
            label: TYPE_LABELS[t],
          }))}
          size="sm"
          value={type}
          onChange={(key) => setType(String(key ?? "started") as Row["type"])}
        />
        <div className="flex flex-col gap-1">
          <span className="text-[12px] font-medium text-muted">Color</span>
          <StatusColorPicker
            ariaLabel="Color"
            value={color}
            onChange={setColor}
          />
        </div>
        <Button
          className="h-8 px-3.5 text-[12px] font-medium"
          isDisabled={pending || !name.trim()}
          size="sm"
          type="submit"
          variant="primary"
        >
          Add status
        </Button>
      </form>

      <ul className="space-y-3">
        {statuses.map((row, index) => {
          const up = moved(statuses, row.id, -1);
          const down = moved(statuses, row.id, 1);
          const isDeleting = deleting === row.id;
          const targets = sameTypeTargets(row);

          return (
            <li
              key={row.id}
              className="space-y-3 rounded-xl border border-separator bg-overlay p-4 text-sm shadow-sm"
            >
              <div className="flex flex-wrap items-center gap-2.5">
                <StatusColorPicker
                  ariaLabel={`Color of ${row.name}`}
                  defaultValue={row.color}
                  onCommit={(hex) => {
                    if (hex !== row.color) {
                      act(() =>
                        updateStatusAction(teamSlug, row.id, {
                          color: hex,
                        }),
                      );
                    }
                  }}
                />
                <TextField
                  className="min-w-40 flex-1"
                  isReadOnly={row.key === "duplicate" || row.key === "triage"}
                  defaultValue={row.name}
                  maxLength={40}
                >
                  <Label className="sr-only">{`Name of ${row.name}`}</Label>
                  <Input
                    className={compactInput}
                    onBlur={(e) => {
                      const next = e.target.value.trim();

                      if (next && next !== row.name) {
                        act(() =>
                          updateStatusAction(teamSlug, row.id, { name: next }),
                        );
                      } else {
                        e.target.value = row.name;
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") e.currentTarget.blur();
                    }}
                  />
                </TextField>
                <span className="rounded-full border border-separator bg-surface px-2.5 py-0.5 text-[11px] font-medium text-muted">
                  {TYPE_LABELS[row.type]}
                </span>
                <span className="min-w-16 text-right text-[12px] tabular-nums text-muted">
                  {row.count} issue{row.count === 1 ? "" : "s"}
                </span>
                <div className="flex items-center gap-1">
                  {/* Reordering swaps same-type neighbours only; when no legal
                      move exists, hide the control instead of shipping a dead
                      button every row would otherwise carry. */}
                  {up ? (
                    <Button
                      isIconOnly
                      aria-label={`Move ${row.name} up`}
                      className="h-7 w-7 min-w-0 text-muted hover:text-foreground"
                      isDisabled={pending}
                      size="sm"
                      variant="ghost"
                      onPress={() =>
                        act(() => reorderStatusesAction(teamSlug, up))
                      }
                    >
                      ↑
                    </Button>
                  ) : null}
                  {down ? (
                    <Button
                      isIconOnly
                      aria-label={`Move ${row.name} down`}
                      className="h-7 w-7 min-w-0 text-muted hover:text-foreground"
                      isDisabled={pending}
                      size="sm"
                      variant="ghost"
                      onPress={() =>
                        act(() => reorderStatusesAction(teamSlug, down))
                      }
                    >
                      ↓
                    </Button>
                  ) : null}
                  {["backlog", "unstarted", "started"].includes(row.type) && (
                    <Button
                      size="sm"
                      variant="ghost"
                      isDisabled={pending}
                      aria-pressed={row.isDefault}
                      aria-label={
                        row.isDefault
                          ? "Clear default " + row.name
                          : "Make " + row.name + " the default"
                      }
                      onPress={() =>
                        act(() =>
                          setDefaultStatusAction(
                            teamSlug,
                            row.isDefault ? null : row.id,
                          ),
                        )
                      }
                    >
                      {row.isDefault ? "Default" : "Set default"}
                    </Button>
                  )}
                  <Button
                    className="h-7 px-2.5 text-[12px] text-danger-soft-foreground hover:bg-danger-soft"
                    isDisabled={
                      pending ||
                      targets.length === 0 ||
                      row.key === "duplicate" ||
                      row.key === "triage"
                    }
                    size="sm"
                    variant="ghost"
                    onPress={() => {
                      setDeleting(isDeleting ? null : row.id);
                      setMoveTo(targets[0]?.id ?? "");
                    }}
                  >
                    Delete
                  </Button>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-separator/70 pt-2.5 text-[12px] text-muted">
                <span className="text-[11px] font-medium text-muted">
                  Required fields:
                </span>
                {REQUIRED_FIELDS.map((field) => (
                  <Checkbox
                    key={field}
                    isSelected={row.requiredFields.includes(field)}
                    onChange={(checked) => {
                      const next = checked
                        ? [...row.requiredFields, field]
                        : row.requiredFields.filter((item) => item !== field);

                      act(() =>
                        updateStatusAction(teamSlug, row.id, {
                          requiredFields: next,
                        }),
                      );
                    }}
                  >
                    <Checkbox.Content>
                      <Checkbox.Control>
                        <Checkbox.Indicator />
                      </Checkbox.Control>
                      <Label className="!text-[12px] !font-normal text-muted">
                        {field}
                      </Label>
                    </Checkbox.Content>
                  </Checkbox>
                ))}
              </div>
              {isDeleting ? (
                <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-separator pt-3">
                  <span className="text-muted">
                    {row.count > 0
                      ? `Move its ${row.count} issue${row.count === 1 ? "" : "s"} to`
                      : "Delete it. Any issues would move to"}
                  </span>
                  <SelectField
                    hideLabel
                    aria-label="Move issues to"
                    className="w-40"
                    fullWidth={false}
                    label="Move issues to"
                    options={targets.map((t) => ({ id: t.id, label: t.name }))}
                    size="sm"
                    value={moveTo}
                    onChange={(key) => setMoveTo(String(key ?? ""))}
                  />
                  <Button
                    isDisabled={pending || !moveTo}
                    variant="danger"
                    onPress={() =>
                      act(async () => {
                        const result = await deleteStatusAction(
                          teamSlug,
                          row.id,
                          moveTo,
                        );

                        setDeleting(null);

                        return result;
                      })
                    }
                  >
                    Delete status
                  </Button>
                  <Button
                    className="text-muted hover:text-foreground"
                    size="sm"
                    variant="ghost"
                    onPress={() => setDeleting(null)}
                  >
                    Cancel
                  </Button>
                </div>
              ) : null}
              <p className="sr-only">
                Position {index + 1} of {statuses.length}
              </p>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
