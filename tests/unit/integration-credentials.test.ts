import { afterEach, describe, expect, it } from "vitest";

import { vi } from "vitest";

vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/rbac", () => ({ assertRole: vi.fn() }));

import {
  decryptCredential,
  encryptCredential,
} from "@/lib/services/integration-credentials";

const originalKey = process.env.CREDENTIAL_ENCRYPTION_KEY;

afterEach(() => {
  if (originalKey === undefined) {
    delete process.env.CREDENTIAL_ENCRYPTION_KEY;
  } else {
    process.env.CREDENTIAL_ENCRYPTION_KEY = originalKey;
  }
});

describe("integration credential encryption", () => {
  it("round-trips AES-256-GCM without storing plaintext", () => {
    process.env.CREDENTIAL_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString(
      "base64",
    );
    const encrypted = encryptCredential("github-secret-value");

    expect(encrypted.ciphertext).not.toContain("github-secret-value");
    expect(encrypted.iv).not.toBe("");
    expect(encrypted.authTag).not.toBe("");
    expect(decryptCredential(encrypted)).toBe("github-secret-value");
  });

  it("rejects tampering", () => {
    process.env.CREDENTIAL_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString(
      "base64",
    );
    const encrypted = encryptCredential("secret");
    const bytes = Buffer.from(encrypted.ciphertext, "base64");

    bytes[0] = bytes[0]! ^ 1;
    expect(() =>
      decryptCredential({
        ...encrypted,
        ciphertext: bytes.toString("base64"),
      }),
    ).toThrow();
  });

  it("fails closed when the deployment key is absent or malformed", () => {
    delete process.env.CREDENTIAL_ENCRYPTION_KEY;
    expect(() => encryptCredential("secret")).toThrow(
      "Credential encryption is not configured",
    );

    process.env.CREDENTIAL_ENCRYPTION_KEY = "too-short";
    expect(() => encryptCredential("secret")).toThrow(
      "Credential encryption key must be 32 bytes",
    );
  });
});
