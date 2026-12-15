import { prisma } from "@/lib/db";
import { sendVerificationEmail } from "@/lib/email";
import { randomToken } from "@/lib/utils";

const VERIFY_PREFIX = "email-verify:";
const VERIFY_MS = 24 * 60 * 60 * 1000;

/** Whether this deployment can send mail at all — Resend is the only provider. */
export function emailDeliveryConfigured() {
  return Boolean(process.env.RESEND_API_KEY);
}

export function verifyIdentifier(email: string) {
  return `${VERIFY_PREFIX}${email}`;
}

export function emailFromVerifyIdentifier(identifier: string) {
  return identifier.startsWith(VERIFY_PREFIX)
    ? identifier.slice(VERIFY_PREFIX.length)
    : null;
}

/**
 * True while a confirmation link for `email` is outstanding — the state that
 * holds sign-in. It can only exist where mail can be delivered: a host without
 * a provider has chosen not to verify email, and keeping the door shut there
 * would lock the account out until its token expired with no way to confirm.
 */
export async function hasPendingEmailVerification(email: string) {
  if (!emailDeliveryConfigured()) return false;

  const row = await prisma.verificationToken.findFirst({
    where: {
      identifier: verifyIdentifier(email),
      expires: { gt: new Date() },
    },
    select: { token: true },
  });

  return Boolean(row);
}

export async function issueEmailVerification(email: string, origin: string) {
  if (!emailDeliveryConfigured()) {
    // The link could never arrive. Confirm the address outright instead of
    // queuing a 24-hour lockout — the same degradation invites use when there
    // is no provider (they fall back to a link the inviter copies by hand).
    await prisma.user.updateMany({
      where: { email, emailVerified: null },
      data: { emailVerified: new Date() },
    });

    return { mailed: false, skipped: true };
  }

  const token = randomToken();
  const identifier = verifyIdentifier(email);

  await prisma.verificationToken.deleteMany({ where: { identifier } });
  await prisma.verificationToken.create({
    data: {
      identifier,
      token,
      expires: new Date(Date.now() + VERIFY_MS),
    },
  });

  const mailed = await sendVerificationEmail({
    to: email,
    verifyUrl: `${origin}/verify/${token}`,
  });

  return { mailed: mailed.sent, skipped: false };
}

export async function completeEmailVerification(token: string) {
  const outcome = await prisma.$transaction(async (tx) => {
    const row = await tx.verificationToken.findUnique({ where: { token } });
    const email = row ? emailFromVerifyIdentifier(row.identifier) : null;

    if (!row || !email || row.expires.getTime() <= Date.now()) return "invalid";

    const deleted = await tx.verificationToken.deleteMany({
      where: { token, expires: { gt: new Date() } },
    });

    if (deleted.count !== 1) return "invalid";

    const updated = await tx.user.updateMany({
      where: { email },
      data: { emailVerified: new Date() },
    });

    return updated.count === 1 ? "ok" : "invalid";
  });

  return outcome === "ok";
}
