import { describe, expect, it } from "vitest";

import { isFormFailure, validationMessage } from "@/lib/form-result";

describe("validationMessage", () => {
  it("names the field and the problem", () => {
    expect(
      validationMessage([
        {
          path: ["name"],
          code: "too_small",
          message: "Too small: expected string to have >=1 characters",
          minimum: 1,
        },
      ]),
    ).toBe("Name can't be empty.");
    expect(
      validationMessage([
        { path: ["name"], code: "too_small", message: "x", minimum: 3 },
      ]),
    ).toBe("Name is too short.");
    expect(
      validationMessage([
        { path: ["targetDate"], code: "invalid_type", message: "x" },
      ]),
    ).toBe("TargetDate is required.");
  });

  it("joins several problems and stops at three", () => {
    const issues = ["a", "b", "c", "d"].map((field) => ({
      path: [field],
      code: "too_big",
      message: "x",
    }));

    expect(validationMessage(issues).split(".").filter(Boolean)).toHaveLength(3);
  });

  it("still reads sensibly for an issue with no field", () => {
    expect(
      validationMessage([{ path: [], code: "custom", message: "x" }]),
    ).toBe("This isn't valid.");
  });
});

describe("isFormFailure", () => {
  it("accepts only an object shaped like a failure", () => {
    expect(isFormFailure({ error: { message: "Name can't be empty." } })).toBe(
      true,
    );
    expect(isFormFailure(undefined)).toBe(false);
    expect(isFormFailure(null)).toBe(false);
    expect(isFormFailure({ ok: true })).toBe(false);
    expect(isFormFailure({ error: "a plain string" })).toBe(false);
  });
});
