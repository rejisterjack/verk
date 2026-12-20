"use client";

import {
  ArrowDownIcon,
  ArrowUpIcon,
  ArchiveBoxIcon,
  ArrowPathIcon,
} from "@heroicons/react/24/outline";
import { Button, Input, Label, TextField } from "@heroui/react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { SelectField } from "@/components/ui/select-field";
import { PROJECT_STATE_TYPES, STATE_COLORS } from "@/lib/project-states";

export type ProjectStateRow = {
  id: string;
  name: string;
  type: string;
  color: string;
  description: string | null;
  position: number;
  indefinite: boolean;
  archivedAt: string | null;
  count: number;
};

const TYPE_OPTIONS = PROJECT_STATE_TYPES.map((type) => ({
  id: type,
  label: type.charAt(0).toUpperCase() + type.slice(1),
}));

export function ProjectStatesEditor({
  teamId,
  initialStates,
}: {
  teamId: string;
  initialStates: ProjectStateRow[];
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [type, setType] = useState<string>("started");
  const [color, setColor] = useState<string>(STATE_COLORS.started);
  const [description, setDescription] = useState("");
  const [indefinite, setIndefinite] = useState(false);
  const [replacementFor, setReplacementFor] = useState<Record<string, string>>(
    {},
  );

  const active = initialStates.filter((s) => !s.archivedAt);
  const archived = initialStates.filter((s) => s.archivedAt);

  async function request(url: string, init: RequestInit) {
    setError(null);
    const res = await fetch(url, {
      ...init,
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", ...init.headers },
    });

    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as {
        error?: string;
      } | null;

      setError(body?.error ?? "Request failed");

      return false;
    }
    start(() => router.refresh());

    return true;
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    const ok = await request(`/api/teams/${teamId}/project-states`, {
      method: "POST",
      body: JSON.stringify({
        name: name.trim(),
        type,
        color,
        description: description.trim() || null,
        indefinite,
      }),
    });

    if (ok) {
      setName("");
      setDescription("");
      setIndefinite(false);
    }
  }

  async function move(index: number, delta: -1 | 1) {
    const target = index + delta;

    if (target < 0 || target >= active.length) return;
    const row = active[index]!;
    const neighbor = active[target]!;

    await request(`/api/teams/${teamId}/project-states/${row.id}`, {
      method: "PATCH",
      body: JSON.stringify({ position: neighbor.position }),
    });
  }

  return (
    <div className="space-y-6">
      {error ? (
        <p
          className="rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-[12px] text-danger-soft-foreground"
          role="alert"
        >
          {error}
        </p>
      ) : null}

      <form
        className="space-y-3 rounded-lg border border-separator bg-surface/40 p-4"
        onSubmit={(e) => void handleCreate(e)}
      >
        <h2 className="text-[13px] font-semibold text-foreground">
          Add project status
        </h2>
        <div className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <TextField isRequired name="name" value={name} onChange={setName}>
            <Label className="!text-[12px] !font-medium !text-muted">
              Name
            </Label>
            <Input
              autoComplete="off"
              className="!h-8 !min-h-8 text-[12px]"
              placeholder="e.g. In review"
            />
          </TextField>

          <SelectField
            label="Category"
            name="type"
            options={TYPE_OPTIONS}
            size="sm"
            value={type}
            onChange={(key) => {
              const next = String(key ?? "started");

              setType(next);
              setColor(
                STATE_COLORS[next as keyof typeof STATE_COLORS] ??
                  STATE_COLORS.started,
              );
            }}
          />

          <TextField name="color" value={color} onChange={setColor}>
            <Label className="!text-[12px] !font-medium !text-muted">
              Color
            </Label>
            <Input
              className="!h-8 !min-h-8 font-mono text-[12px]"
              placeholder="#f59e0b"
            />
          </TextField>

          <TextField name="description" value={description} onChange={setDescription}>
            <Label className="!text-[12px] !font-medium !text-muted">
              Description
            </Label>
            <Input
              className="!h-8 !min-h-8 text-[12px]"
              placeholder="Optional note"
            />
          </TextField>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <label className="inline-flex items-center gap-2 text-[12px] text-muted">
            <input
              checked={indefinite}
              name="indefinite"
              type="checkbox"
              onChange={(e) => setIndefinite(e.target.checked)}
            />
            Indefinite (no target date expected)
          </label>
          <Button
            className="h-7 text-[12px]"
            isDisabled={!name.trim() || pending}
            size="sm"
            type="submit"
            variant="primary"
          >
            Add status
          </Button>
        </div>
      </form>

      <section className="overflow-hidden rounded-lg border border-separator bg-background">
        <div className="flex items-center justify-between border-b border-separator/70 bg-surface/50 px-4 py-2 text-[11px] font-medium text-muted">
          <span>Active statuses ({active.length})</span>
          <span>Projects · Order · Actions</span>
        </div>
        {active.length === 0 ? (
          <p className="px-4 py-8 text-center text-[13px] text-muted">
            No custom project statuses yet. Projects use the default coarse
            lifecycle until you add one above.
          </p>
        ) : (
          <ul className="divide-y divide-separator/60">
            {active.map((state, index) => {
              const replacements = active
                .filter((s) => s.id !== state.id)
                .map((s) => ({ id: s.id, label: s.name }));

              return (
                <li
                  key={state.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-[13px]"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <span
                      aria-hidden
                      className="size-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: state.color }}
                    />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-foreground">
                          {state.name}
                        </span>
                        <span className="rounded-full border border-separator bg-surface px-2 py-px text-[11px] text-muted">
                          {state.type}
                        </span>
                        {state.indefinite ? (
                          <span className="rounded-full border border-separator bg-surface px-2 py-px text-[11px] text-muted">
                            indefinite
                          </span>
                        ) : null}
                      </div>
                      {state.description ? (
                        <p className="truncate text-[12px] text-muted">
                          {state.description}
                        </p>
                      ) : null}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[12px] tabular-nums text-muted">
                      {state.count}{" "}
                      {state.count === 1 ? "project" : "projects"}
                    </span>
                    <div className="flex items-center gap-0.5">
                      <Button
                        isIconOnly
                        aria-label={`Move ${state.name} up`}
                        className="size-7 text-muted"
                        isDisabled={index === 0 || pending}
                        size="sm"
                        variant="ghost"
                        onPress={() => void move(index, -1)}
                      >
                        <ArrowUpIcon className="size-3.5" />
                      </Button>
                      <Button
                        isIconOnly
                        aria-label={`Move ${state.name} down`}
                        className="size-7 text-muted"
                        isDisabled={index === active.length - 1 || pending}
                        size="sm"
                        variant="ghost"
                        onPress={() => void move(index, 1)}
                      >
                        <ArrowDownIcon className="size-3.5" />
                      </Button>
                    </div>
                    {state.count > 0 && replacements.length > 0 ? (
                      <div className="w-36">
                        <SelectField
                          hideLabel
                          aria-label={`Replacement for ${state.name}`}
                          label="Replacement"
                          options={replacements}
                          placeholder="Move to…"
                          size="sm"
                          value={replacementFor[state.id] ?? null}
                          onChange={(key) =>
                            setReplacementFor((prev) => ({
                              ...prev,
                              [state.id]: String(key ?? ""),
                            }))
                          }
                        />
                      </div>
                    ) : null}
                    <Button
                      className="h-7 gap-1 px-2 text-[12px] text-muted hover:text-foreground"
                      isDisabled={
                        pending ||
                        (state.count > 0 && !replacementFor[state.id])
                      }
                      size="sm"
                      variant="ghost"
                      onPress={() =>
                        void request(
                          `/api/teams/${teamId}/project-states/${state.id}`,
                          {
                            method: "DELETE",
                            body: JSON.stringify(
                              state.count > 0
                                ? {
                                    replacementStatusId:
                                      replacementFor[state.id],
                                  }
                                : {},
                            ),
                          },
                        )
                      }
                    >
                      <ArchiveBoxIcon className="size-3.5" />
                      <span>Archive</span>
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {archived.length > 0 ? (
        <section className="overflow-hidden rounded-lg border border-separator bg-background">
          <div className="border-b border-separator/70 bg-surface/50 px-4 py-2 text-[11px] font-medium text-muted">
            Archived statuses ({archived.length})
          </div>
          <ul className="divide-y divide-separator/60">
            {archived.map((state) => (
              <li
                key={state.id}
                className="flex items-center justify-between gap-3 px-4 py-2.5 text-[13px] text-muted"
              >
                <div className="flex items-center gap-2">
                  <span
                    aria-hidden
                    className="size-2.5 shrink-0 rounded-full opacity-60"
                    style={{ backgroundColor: state.color }}
                  />
                  <span>{state.name}</span>
                  <span className="rounded-full border border-separator px-2 py-px text-[11px]">
                    {state.type}
                  </span>
                </div>
                <Button
                  className="h-7 gap-1 px-2 text-[12px]"
                  isDisabled={pending}
                  size="sm"
                  variant="ghost"
                  onPress={() =>
                    void request(
                      `/api/teams/${teamId}/project-states/${state.id}/restore`,
                      { method: "POST" },
                    )
                  }
                >
                  <ArrowPathIcon className="size-3.5" />
                  <span>Restore</span>
                </Button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
