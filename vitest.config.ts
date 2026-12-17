import path from "node:path";

import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/unit/**/*.test.ts"],
    // Phases and the knowledge workspace are opt-in in the product (ADR 0017); most suites
    // exercise them, so the test environment opts in. `staged-surfaces.test.ts` clears these
    // to check the defaults.
    env: { VERK_PHASES: "1", VERK_KNOWLEDGE_WORKSPACE: "1" },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "."),
    },
  },
});
