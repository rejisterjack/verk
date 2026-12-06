import { describe, expect, it } from "vitest";

import {
  KNOWLEDGE_CAPABILITIES,
  capabilityAtLeast,
  describeCapability,
  maxCapability,
  minCapability,
  parseCapability,
} from "@/lib/knowledge/capabilities";

describe("knowledge capabilities", () => {
  it("are ordered VIEW < COMMENT < EDIT < MANAGE", () => {
    expect(KNOWLEDGE_CAPABILITIES).toEqual(["VIEW", "COMMENT", "EDIT", "MANAGE"]);
    expect(capabilityAtLeast("MANAGE", "EDIT")).toBe(true);
    expect(capabilityAtLeast("EDIT", "EDIT")).toBe(true);
    expect(capabilityAtLeast("VIEW", "EDIT")).toBe(false);
    expect(capabilityAtLeast("COMMENT", "MANAGE")).toBe(false);
  });

  it("pick the strongest and weakest of two capabilities", () => {
    expect(maxCapability("VIEW", "EDIT")).toBe("EDIT");
    expect(maxCapability("MANAGE", "COMMENT")).toBe("MANAGE");
    expect(maxCapability(null, "VIEW")).toBe("VIEW");
    expect(maxCapability(null, null)).toBeNull();
    expect(minCapability("EDIT", "VIEW")).toBe("VIEW");
    expect(minCapability(null, "VIEW")).toBe("VIEW");
    expect(minCapability(null, null)).toBeNull();
  });

  it("parse only real capabilities from external input", () => {
    expect(parseCapability("EDIT")).toBe("EDIT");
    expect(parseCapability("edit")).toBeNull();
    expect(parseCapability("OWNER")).toBeNull();
    expect(parseCapability(undefined)).toBeNull();
    expect(parseCapability(42)).toBeNull();
  });

  it("describe themselves for pickers and audit rows", () => {
    expect(describeCapability("VIEW")).toBe("Can view");
    expect(describeCapability("MANAGE")).toBe("Can manage");
  });
});
