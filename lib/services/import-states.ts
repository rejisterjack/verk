import { rememberInventory } from "@/lib/services/import-inventory";
import type { WorkflowStatusType } from "@/lib/generated/prisma/client";

import { crosswalkTargets } from "@/lib/import/crosswalk";
import { prisma } from "@/lib/db";
import { fetchLinearWorkflowStates } from "@/lib/import/linear-pages";
import { createWorkflowStatus, getWorkflow } from "@/lib/services/workflow";
import {
  isReservedState,
  RESERVED_STATE_KEYS,
  STATE_TYPE_ORDER,
  TYPE_COLORS,
  slugifyKey,
} from "@/lib/workflow";

/** Linear's named state colours onto hex; a colour Linear already gives as hex is kept. */
const NAMED_COLORS: Record<string, string> = {
  grey: "#94a3b8",
  gray: "#94a3b8",
  blue: "#3b82f6",
  green: "#22c55e",
  yellow: "#f59e0b",
  orange: "#f97316",
  brown: "#a16207",
  red: "#ef4444",
  purple: "#8b5cf6",
  indigo: "#6366f1",
  pink: "#ec4899",
};

/** Linear's colour as hex: a hex value is kept, a named one mapped, anything else the fallback. */
export function linearColor(
  linear: string | null | undefined,
  fallback: string | null,
): string | null {
  if (linear && /^#[0-9a-fA-F]{6}$/.test(linear)) return linear;

  return NAMED_COLORS[(linear ?? "").trim().toLowerCase()] ?? fallback;
}

export function stateColor(
  linear: string | null | undefined,
  type: WorkflowStatusType,
): string {
  return linearColor(linear, TYPE_COLORS[type]) ?? TYPE_COLORS[type];
}

/** Linear's state type onto Verk's, Triage and Duplicate included; `null` for one not known. */
export function stateTypeOf(
  linear: string | null | undefined,
): WorkflowStatusType | null {
  const type = (linear ?? "").trim().toLowerCase();

  return (STATE_TYPE_ORDER as readonly string[]).includes(type)
    ? (type as WorkflowStatusType)
    : null;
}

/** The column type a Linear state is imported as. */
export function importedStateType(
  linear: string | null | undefined,
): WorkflowStatusType | null {
  return stateTypeOf(linear);
}

export type ImportedStates = {
  /** The states this import created, in Linear's order. */
  created: { id: string; name: string }[];
  /** How many states the team already had (the six defaults, usually) and gave Linear's look. */
  existing: number;
  /** How many of those took Linear's colour and place. */
  updated: number;
  /** Linear has a Triage state for this team: its issues arrive in triage. */
  triage: boolean;
};

/**
 * Gives the team the workflow states it has in Linear, in Linear's order, before any issue is
 * imported (ADR 0022). A state the team already has by name is kept, the six defaults usually;
 * the others are created through the rules the workflow settings use (at most thirty, unique
 * names, kept grouped by type). With a `runId`, every Linear state is mapped to the row it became.
 */
export async function importLinearStates(
  teamId: string,
  apiKey: string,
  teamKey: string,
  runId?: string | null,
  scope?: { workspaceId: string | null; source: string },
): Promise<ImportedStates> {
  const { nodes } = await fetchLinearWorkflowStates(apiKey, teamKey);
  if (runId) await rememberInventory(runId, "state", nodes);
  const existing = await getWorkflow(teamId);
  const known = scope
    ? await crosswalkTargets(
        scope,
        "state",
        nodes.map((node) => node.id),
      )
    : new Map<string, string>();
  const positions = new Map<string, number>();
  const created: { id: string; name: string }[] = [];
  let triage = false;
  let updated = 0;

  for (const state of nodes) {
    const linearType = state.type.trim().toLowerCase();
    const type = importedStateType(linearType);

    if (!type) continue;
    const name = state.name.trim();
    const key = name.toLowerCase();
    const color = stateColor(state.color, type);
    const mapped = known.get(state.id);
    // Triage and Duplicate are the team's reserved states: the source's map onto those rows.
    const reserved = (RESERVED_STATE_KEYS as readonly string[]).includes(linearType)
      ? (linearType as "triage" | "duplicate")
      : null;

    if (reserved === "triage") triage = true;
    const kept = mapped
      ? existing.find((row) => row.id === mapped)
      : reserved
        ? existing.find((row) => row.key === reserved)
        : existing.find(
            (row) =>
              !isReservedState(row) && row.name.trim().toLowerCase() === key,
          );
    if (mapped && !kept)
      throw new Error(`Workflow state "${name}" belongs to another team`);
    if (kept && kept.type !== type)
      throw new Error(`Workflow state "${name}" has an incompatible type`);
    let id = kept?.id;
    if (!id && reserved) {
      const row = await prisma.workflowStatus.create({
        data: {
          teamId,
          key: reserved,
          name,
          type,
          color,
          position:
            reserved === "triage" ? -1 : existing.length + created.length,
        },
      });
      id = row.id;
      created.push({ id, name });
    } else if (!id) {
      const row = await createWorkflowStatus(
        teamId,
        {
          name,
          type,
          color,
          key: slugifyKey(name),
        },
        "ADMIN",
      );

      id = row.id;
      created.push({ id, name });
    } else if (kept && (kept.color !== color || kept.name !== name)) {
      if (
        !reserved &&
        existing.some(
          (row) => row.id !== id && row.name.trim().toLowerCase() === key,
        )
      )
        throw new Error(`Workflow name "${name}" is already used`);
      await prisma.workflowStatus.update({
        where: { id, teamId },
        data: { color, name },
      });
      updated++;
    }
    if (positions.has(id))
      throw new Error(`Two Linear workflow states mapped to "${name}"`);
    positions.set(id, state.position);
    if (runId && state.id) {
      await prisma.importMapping.upsert({
        where: { runId_sourceId: { runId, sourceId: state.id } },
        create: {
          runId,
          sourceId: state.id,
          targetType: "state",
          targetId: id,
        },
        update: { targetId: id },
      });
    }
  }

  // Insertions shift later positions. Apply the final ordering after all states exist.
  // Triage keeps its place ahead of the board; everything else takes Linear's order by type.
  const all = (await getWorkflow(teamId)).filter((row) => row.key !== "triage");
  const ordered = STATE_TYPE_ORDER.flatMap((type) =>
    all
      .filter((row) => row.type === type)
      .sort(
        (a, b) =>
          (positions.get(a.id) ?? Infinity) -
            (positions.get(b.id) ?? Infinity) || a.position - b.position,
      ),
  );
  const moves = ordered.flatMap((row, position) =>
    row.position === position
      ? []
      : [
          prisma.workflowStatus.update({
            where: { id: row.id, teamId },
            data: { position },
          }),
        ],
  );
  if (moves.length) await prisma.$transaction(moves);
  return { created, updated, existing: existing.length, triage };
}
