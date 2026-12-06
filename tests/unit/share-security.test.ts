import { beforeEach, describe, expect, it, vi } from "vitest";
import bcrypt from "bcryptjs";

const db = vi.hoisted(() => ({
  documentShareLink: {
    findUnique: vi.fn(async () => null),
    create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
      id: "link-1",
      scope: data.scope,
      expiresAt: data.expiresAt,
      createdAt: new Date(),
    })),
    update: vi.fn(async () => ({})),
  },
  document: {
    findUnique: vi.fn(async () => ({
      workspace: { knowledgeSharesEnabled: true },
    })),
  },
}));

vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/services/knowledge-policy", () => ({
  requireDocumentCapability: vi.fn(async () => ({ capability: "MANAGE" })),
}));

import {
  createPageShareLink,
  getLiveShareLink,
  verifySharePasscode,
} from "@/lib/services/knowledge-governance";
import {
  SHARE_SESSION_MAX_AGE_SECONDS,
  openShareSession,
  sealShareSession,
  shareSessionMaxAge,
} from "@/lib/share-session";

const PRINCIPAL = { type: "user" as const, userId: "user-1" };

beforeEach(() => {
  vi.stubEnv("AUTH_SECRET", "unit-test-secret");
  vi.clearAllMocks();
});

describe("share session cookie", () => {
  it("round-trips: a sealed session opens for its own link", () => {
    const sealed = sealShareSession("link-1", null);

    expect(openShareSession(sealed, "link-1")).toBe(true);
  });

  it("rejects a tampered signature", () => {
    const sealed = sealShareSession("link-1", null);
    const [id, exp, sig] = sealed.split(".");
    const flipped = sig!.slice(0, -1) + (sig!.endsWith("a") ? "b" : "a");

    expect(openShareSession(`${id}.${exp}.${flipped}`, "link-1")).toBe(false);
  });

  it("rejects a session sealed for a different link", () => {
    const sealed = sealShareSession("link-1", null);

    expect(openShareSession(sealed, "link-2")).toBe(false);
  });

  it("rejects malformed and empty values", () => {
    expect(openShareSession(undefined, "link-1")).toBe(false);
    expect(openShareSession("", "link-1")).toBe(false);
    expect(openShareSession("no-dots", "link-1")).toBe(false);
  });

  it("expires with the link and never outlives the one-hour ceiling", () => {
    const now = new Date("2026-06-01T00:00:00Z");

    expect(shareSessionMaxAge(null, now)).toBe(SHARE_SESSION_MAX_AGE_SECONDS);
    expect(
      shareSessionMaxAge(new Date(now.getTime() + 10 * 60_000), now),
    ).toBe(600);
    expect(
      shareSessionMaxAge(new Date(now.getTime() - 1), now),
    ).toBe(0);
    expect(
      shareSessionMaxAge(new Date(now.getTime() + 24 * 3600_000), now),
    ).toBe(SHARE_SESSION_MAX_AGE_SECONDS);
  });

  it("stops validating once the sealed expiry passes", () => {
    const now = new Date("2026-06-01T00:00:00Z");
    const sealed = sealShareSession("link-1", null, now);
    const later = new Date(now.getTime() + SHARE_SESSION_MAX_AGE_SECONDS * 1000 + 1000);

    expect(openShareSession(sealed, "link-1", now)).toBe(true);
    expect(openShareSession(sealed, "link-1", later)).toBe(false);
  });
});

describe("passcode hashing", () => {
  it("createPageShareLink stores a bcrypt hash, never a fast digest of the passcode", async () => {
    const link = await createPageShareLink("user-1", PRINCIPAL, "page-1", {
      passcode: "open-sesame",
    });

    const created = db.documentShareLink.create.mock.calls[0]![0] as {
      data: Record<string, unknown>;
    };

    expect(String(created.data.passcodeHash)).toMatch(/^\$2[aby]\$/);
    expect(String(created.data.passcodeHash)).not.toContain("open-sesame");
    expect(link.token).toMatch(/^vks_/);
  });

  it("verifies correct passcodes and rejects wrong or missing ones", async () => {
    const hash = await bcrypt.hash("hunter2", 4);

    expect(await verifySharePasscode({ passcodeHash: hash }, "hunter2")).toBe(
      true,
    );
    expect(await verifySharePasscode({ passcodeHash: hash }, "wrong")).toBe(
      false,
    );
    expect(await verifySharePasscode({ passcodeHash: hash }, undefined)).toBe(
      false,
    );
  });

  it("treats links without a passcode as open", async () => {
    expect(await verifySharePasscode({ passcodeHash: null }, undefined)).toBe(
      true,
    );
  });
});

describe("getLiveShareLink", () => {
  const link = {
    id: "link-1",
    passcodeHash: null,
    scope: "VIEW",
    expiresAt: null,
    revokedAt: null,
    document: {
      id: "page-1",
      title: "Spec",
      body: "body",
      workspace: { knowledgeSharesEnabled: true },
    },
  };

  it("returns a live link", async () => {
    db.documentShareLink.findUnique.mockResolvedValue(link);

    expect(await getLiveShareLink("vks_token")).toMatchObject({ id: "link-1" });
  });

  it("answers null for unknown, revoked, expired and sharing-disabled links alike", async () => {
    db.documentShareLink.findUnique.mockResolvedValue(null);
    expect(await getLiveShareLink("vks_unknown")).toBeNull();

    db.documentShareLink.findUnique.mockResolvedValue({
      ...link,
      revokedAt: new Date(),
    });
    expect(await getLiveShareLink("vks_revoked")).toBeNull();

    db.documentShareLink.findUnique.mockResolvedValue({
      ...link,
      expiresAt: new Date(Date.now() - 1000),
    });
    expect(await getLiveShareLink("vks_expired")).toBeNull();

    db.documentShareLink.findUnique.mockResolvedValue({
      ...link,
      document: { ...link.document, workspace: { knowledgeSharesEnabled: false } },
    });
    expect(await getLiveShareLink("vks_disabled")).toBeNull();
  });
});
