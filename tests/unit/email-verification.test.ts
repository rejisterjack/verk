import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  verificationToken: {
    findFirst: vi.fn(),
    deleteMany: vi.fn(),
    create: vi.fn(),
  },
  user: { updateMany: vi.fn() },
}));

const mail = vi.hoisted(() => ({ sendVerificationEmail: vi.fn() }));

vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/email", () => ({
  sendVerificationEmail: mail.sendVerificationEmail,
}));

import {
  emailDeliveryConfigured,
  hasPendingEmailVerification,
  issueEmailVerification,
} from "@/lib/services/email-verification";

const ORIGIN = "http://localhost:23817";

describe("email verification without a mail provider", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    delete process.env.RESEND_API_KEY;
  });

  it("confirms the address at registration instead of queuing a lockout", async () => {
    // The regression: a token row used to be written even when no mail could go
    // out, and its mere existence held sign-in for 24 hours.
    const result = await issueEmailVerification("ada@example.com", ORIGIN);

    expect(result).toEqual({ mailed: false, skipped: true });
    expect(db.user.updateMany).toHaveBeenCalledWith({
      where: { email: "ada@example.com", emailVerified: null },
      data: { emailVerified: expect.any(Date) },
    });
    expect(db.verificationToken.create).not.toHaveBeenCalled();
    expect(mail.sendVerificationEmail).not.toHaveBeenCalled();
  });

  it("never reports a pending confirmation, even for a token left over from before", async () => {
    db.verificationToken.findFirst.mockResolvedValue({ token: "left-over" });

    await expect(hasPendingEmailVerification("ada@example.com")).resolves.toBe(
      false,
    );
    expect(db.verificationToken.findFirst).not.toHaveBeenCalled();
  });

  it("says mail cannot be sent", () => {
    expect(emailDeliveryConfigured()).toBe(false);
  });
});

describe("email verification with a mail provider", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.RESEND_API_KEY = "re_test_key";
  });

  afterEach(() => {
    delete process.env.RESEND_API_KEY;
  });

  it("issues a one-time token and sends the link", async () => {
    mail.sendVerificationEmail.mockResolvedValue({ sent: true });

    const result = await issueEmailVerification("ada@example.com", ORIGIN);

    expect(result).toEqual({ mailed: true, skipped: false });
    expect(db.user.updateMany).not.toHaveBeenCalled();
    expect(db.verificationToken.deleteMany).toHaveBeenCalledWith({
      where: { identifier: "email-verify:ada@example.com" },
    });
    expect(db.verificationToken.create).toHaveBeenCalledTimes(1);

    // `mock.calls` is a list of argument lists: the first argument of the first call.
    const [[call]] = db.verificationToken.create.mock.calls as unknown as [
      [{ data: { identifier: string; expires: Date } }],
    ];

    expect(call.data.identifier).toBe("email-verify:ada@example.com");
    expect(call.data.expires.getTime()).toBeGreaterThan(Date.now());
    expect(mail.sendVerificationEmail).toHaveBeenCalledWith({
      to: "ada@example.com",
      verifyUrl: expect.stringMatching(/^http:\/\/localhost:23817\/verify\//),
    });
  });

  it("reports a send failure without pretending the mail went out", async () => {
    mail.sendVerificationEmail.mockResolvedValue({ sent: false });

    const result = await issueEmailVerification("ada@example.com", ORIGIN);

    expect(result).toEqual({ mailed: false, skipped: false });
  });

  it("holds sign-in while a live token is outstanding", async () => {
    db.verificationToken.findFirst.mockResolvedValue({ token: "t" });

    await expect(hasPendingEmailVerification("ada@example.com")).resolves.toBe(
      true,
    );
    expect(db.verificationToken.findFirst).toHaveBeenCalledWith({
      where: {
        identifier: "email-verify:ada@example.com",
        expires: { gt: expect.any(Date) },
      },
      select: { token: true },
    });
  });
});
