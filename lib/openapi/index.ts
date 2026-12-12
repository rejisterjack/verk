/**
 * The public OpenAPI document served at GET /api/openapi. Composed from the
 * domain path modules; tests/unit/openapi-coverage.test.ts asserts it covers
 * every public route under app/api (internal surfaces sit on a justified
 * allowlist there).
 */
import { adminPaths } from "./paths/admin";
import { corePaths } from "./paths/core";
import { issuePaths } from "./paths/issues";
import { planningPaths } from "./paths/planning";
import { teamPaths } from "./paths/team";
import { workspacePaths } from "./paths/workspaces";
import { openApiComponents } from "./schemas";

export const openApiDocument = {
  openapi: "3.1.0",
  info: {
    title: "Verk API",
    version: "1.0.0",
    description:
      "Team-scoped issue, search, analytics, and workspace governance API. Every error is the { error, code, details } envelope; writes that can race take If-Match revisions and answer 409/412 with the current row.",
  },
  servers: [{ url: "/", description: "Current Verk deployment" }],
  security: [{ bearerAuth: [] }],
  components: openApiComponents,
  paths: {
    ...corePaths,
    ...issuePaths,
    ...planningPaths,
    ...teamPaths,
    ...adminPaths,
    ...workspacePaths,
  },
} as const;
