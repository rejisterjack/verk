/**
 * Versioned adapters for the parts of a source that are configuration rather than records:
 * team settings, issue templates, saved views and rules. An adapter states what it carries and
 * the version of that shape. Whatever the source may hold that no adapter carries is written
 * on the run as one exception per operation, so it is never dropped in silence: an import that
 * leaves automations behind says so, and a cutover cannot be approved over an open exception.
 */

export type SourceAdapter = {
  kind: "settings" | "templates" | "views" | "rules";
  /** Bumped whenever what the adapter takes from the source changes. */
  version: number;
  /** What the adapter carries, in a person's terms. */
  takes: string[];
  /** What the source may hold that no adapter carries, and why. */
  unmappable: { operation: string; reason: string }[];
};

export const SOURCE_ADAPTERS: readonly SourceAdapter[] = [
  {
    kind: "settings",
    version: 1,
    takes: [
      "Triage on or off",
      "cycles on or off, their length and cooldown",
      "automatic closing and archiving periods",
      "the default issue state",
      "the estimate scale",
    ],
    unmappable: [],
  },
  {
    kind: "templates",
    version: 1,
    takes: ["issue templates with their fields"],
    unmappable: [],
  },
  {
    kind: "views",
    version: 1,
    takes: ["custom views: their filter, display, owner and sharing"],
    unmappable: [
      {
        operation: "team layouts and project views",
        reason:
          "no adapter carries them yet (the views adapter is version 1); they are rebuilt by hand from the source's display settings",
      },
    ],
  },
  {
    kind: "rules",
    version: 0,
    takes: [],
    unmappable: [
      {
        operation: "workflow automations and triage rules",
        reason:
          "no adapter carries them yet (the rules adapter is version 0); they are rebuilt by hand from the source's automation screens",
      },
    ],
  },
];

/** Adapter versions by kind, for the run's report. */
export function adapterVersions(): Record<string, number> {
  return Object.fromEntries(
    SOURCE_ADAPTERS.map((adapter) => [adapter.kind, adapter.version]),
  );
}

/** One entry per operation no adapter carries, as the run's report states them. */
export function unmappableOperations() {
  return SOURCE_ADAPTERS.flatMap((adapter) =>
    adapter.unmappable.map((item) => ({
      adapter: adapter.kind,
      version: adapter.version,
      operation: item.operation,
      message: `${adapter.kind}: ${item.operation} were not imported. ${item.reason}.`,
    })),
  );
}
