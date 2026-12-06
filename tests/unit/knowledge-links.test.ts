import { describe, expect, it } from "vitest";

import {
  documentLinkTargetId,
  validateDocumentLink,
} from "@/lib/knowledge/links";

describe("document link validation", () => {
  it("accepts a kind with exactly its matching target", () => {
    expect(
      validateDocumentLink({ kind: "PROJECT", projectId: "p1" }),
    ).toMatchObject({ ok: true, target: "projectId" });
    expect(
      validateDocumentLink({ kind: "INITIATIVE", initiativeId: "i1" }),
    ).toMatchObject({ ok: true, target: "initiativeId" });
    expect(validateDocumentLink({ kind: "ISSUE", issueId: "s1" })).toMatchObject(
      { ok: true, target: "issueId" },
    );
    expect(
      validateDocumentLink({ kind: "MILESTONE", milestoneId: "m1" }),
    ).toMatchObject({ ok: true, target: "milestoneId" });
  });

  it("refuses a link with no target", () => {
    expect(validateDocumentLink({ kind: "PROJECT" })).toMatchObject({
      ok: false,
    });
    expect(
      validateDocumentLink({ kind: "PROJECT", projectId: null }),
    ).toMatchObject({ ok: false });
  });

  it("refuses a link with more than one target", () => {
    expect(
      validateDocumentLink({
        kind: "PROJECT",
        projectId: "p1",
        issueId: "s1",
      }),
    ).toMatchObject({ ok: false });
  });

  it("refuses a kind that does not match the set target", () => {
    expect(
      validateDocumentLink({ kind: "PROJECT", issueId: "s1" }),
    ).toMatchObject({ ok: false });
    expect(
      validateDocumentLink({ kind: "ISSUE", projectId: "p1" }),
    ).toMatchObject({ ok: false });
  });

  it("refuses kinds whose target column does not exist yet", () => {
    expect(validateDocumentLink({ kind: "PHASE" })).toMatchObject({
      ok: false,
    });
  });

  it("reads the target id from whichever column holds it", () => {
    expect(
      documentLinkTargetId({
        projectId: null,
        initiativeId: "i1",
        issueId: null,
        milestoneId: null,
      }),
    ).toBe("i1");
    expect(
      documentLinkTargetId({
        projectId: null,
        initiativeId: null,
        issueId: null,
        milestoneId: null,
      }),
    ).toBeNull();
  });
});
