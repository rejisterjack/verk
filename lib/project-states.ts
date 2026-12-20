import type {
  ProjectStateKind,
  ProjectStatus,
} from "@/lib/generated/prisma/client";

/**
 * Pure facts about project statuses, shared by the project-status service, the project service
 * and the Linear import. A project sits in one `ProjectState`, which carries a Linear-style
 * lifecycle type, a name, a colour and an order; `Project.status` is the coarse category that
 * state resolves to, written only by `resolveProjectStatus` from this map.
 *
 * `paused` has no coarse value. A paused project is still in progress and the pause itself lives
 * on the state, which is how Linear's deprecated-but-present type is kept rather than dropped.
 */
export const STATE_CATEGORY: Record<ProjectStateKind, ProjectStatus> = {
  backlog: "BACKLOG",
  planned: "PLANNED",
  started: "IN_PROGRESS",
  paused: "IN_PROGRESS",
  completed: "COMPLETED",
  canceled: "CANCELLED",
};

/** The lifecycle types, in the order a project flow reads: backlog first, canceled last. */
export const PROJECT_STATE_TYPES = [
  "backlog",
  "planned",
  "started",
  "paused",
  "completed",
  "canceled",
] as const satisfies readonly ProjectStateKind[];

/** The states that stand for each coarse category, most representative first. */
export const TYPES_FOR_CATEGORY: Record<ProjectStatus, ProjectStateKind[]> = {
  BACKLOG: ["backlog"],
  PLANNED: ["planned"],
  IN_PROGRESS: ["started", "paused"],
  COMPLETED: ["completed"],
  CANCELLED: ["canceled"],
};

export const STATE_COLORS: Record<ProjectStateKind, string> = {
  backlog: "#94a3b8",
  planned: "#64748b",
  started: "#f59e0b",
  paused: "#a78bfa",
  completed: "#22c55e",
  canceled: "#ef4444",
};

export const MAX_PROJECT_STATES = 30;

/** Whether a source type names a status this workspace can hold (case-insensitively). */
export function isProjectStateType(value: string): value is ProjectStateKind {
  return (PROJECT_STATE_TYPES as readonly string[]).includes(
    value.toLowerCase(),
  );
}
