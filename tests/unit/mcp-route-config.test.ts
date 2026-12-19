import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { MCP_MAX_DURATION_SECONDS } from "@/lib/mcp/protocol";

/**
 * Next.js reads route segment config (`maxDuration`, `runtime`) by static
 * analysis of the route file, so `export const maxDuration = SOME_CONSTANT` is
 * not recognised: the build warns "Unknown identifier" and the limit is never
 * applied. tsc and the unit tests cannot see that, so this pins it: a literal
 * in each MCP route, equal to the one named constant.
 */

const ROUTES = [
  "app/api/mcp/route.ts",
  "app/api/mcp/readonly/route.ts",
  "app/api/mcp/teams/[teamId]/route.ts",
];

describe("the MCP routes' segment config", () => {
  for (const route of ROUTES) {
    it(`${route} declares maxDuration as a literal, equal to the constant`, () => {
      const source = readFileSync(join(process.cwd(), route), "utf8");
      const declared = /export const maxDuration = (\S+);/.exec(source)?.[1];

      expect(declared, "maxDuration must be declared").toBeDefined();
      expect(declared, "a literal number, not an identifier").toMatch(/^\d+$/);
      expect(Number(declared)).toBe(MCP_MAX_DURATION_SECONDS);
    });
  }
});
