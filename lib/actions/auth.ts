"use server";

import bcrypt from "bcryptjs";
import { AuthError } from "next-auth";
import { headers } from "next/headers";

import { isPrivateHost } from "@/lib/auth-allowlist";
import { signIn, signOut } from "@/lib/auth";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { sendExistingAccountEmail } from "@/lib/email";
import { rateLimitShared } from "@/lib/rate-limit";
import {
  emailDeliveryConfigured,
  hasPendingEmailVerification,
  issueEmailVerification,
} from "@/lib/services/email-verification";
import { revokeSession } from "@/lib/services/sessions";
import { isTwoFactorEnabled } from "@/lib/services/two-factor";
import { isDemoMode } from "@/lib/utils";
import { registerSchema } from "@/lib/validators";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function authThrottle(action: string) {
  const h = await headers();
  const ip = h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";

  return rateLimitShared(`auth:${action}:${ip}`, 30, 60_000);
}

/** The app origin as this request saw it: confirmation and sign-in links are built from it. */
async function requestOrigin() {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:23817";
  const proto = h.get("x-forwarded-proto") ?? "http";

  return process.env.AUTH_URL ?? `${proto}://${host}`;
}

/**
 * What the register form says after a submission. It is the same for an address
 * that is new and one that already has an account, so the form cannot be used to
 * find out which emails are registered.
 */
function registrationMessage() {
  return emailDeliveryConfigured()
    ? "Check your email and open the confirmation link before signing in."
    : "If this address is new, your account is ready. Sign in with your email and password.";
}

export async function registerAction(formData: FormData) {
  if (isDemoMode()) {
    return {
      error: "Registration is disabled on the public demo. Use demo@verk.dev.",
    };
  }

  if (isPrivateHost()) {
    return {
      error: "This host is private. Deploy your own Verk to create an account.",
    };
  }

  const throttle = await authThrottle("register");

  if (!throttle.ok) {
    return { error: "Too many attempts. Try again shortly." };
  }

  const parsed = registerSchema.safeParse({
    name: formData.get("name"),
    email: formData.get("email"),
    password: formData.get("password"),
  });

  if (!parsed.success) {
    return { error: "Invalid registration details" };
  }

  const email = parsed.data.email.toLowerCase();
  const existing = await prisma.user.findUnique({ where: { email } });

  if (existing) {
    // The same answer a fresh registration gets, so the form reveals nothing.
    // Where mail is configured the real owner is told (at most a few times an
    // hour) so nobody is left waiting for a confirmation link never sent.
    const notice = await rateLimitShared(
      `auth:register-notice:${email}`,
      3,
      60 * 60_000,
    );

    if (notice.ok) {
      await sendExistingAccountEmail({
        to: email,
        signInUrl: `${await requestOrigin()}/login`,
      });
    }

    return { message: registrationMessage() };
  }

  const passwordHash = await bcrypt.hash(parsed.data.password, 10);

  await prisma.user.create({
    data: {
      name: parsed.data.name,
      email,
      passwordHash,
    },
  });

  const verification = await issueEmailVerification(
    email,
    await requestOrigin(),
  );

  return {
    message:
      verification.mailed || verification.skipped
        ? registrationMessage()
        : "We could not send the confirmation email. Sign in and choose Resend confirmation email.",
  };
}

export async function loginAction(formData: FormData) {
  const throttle = await authThrottle("login");

  if (!throttle.ok) {
    return { error: "Too many attempts. Try again shortly." };
  }

  const email = String(formData.get("email") ?? "").toLowerCase();
  const password = String(formData.get("password") ?? "");
  const code = String(formData.get("code") ?? "").trim();
  const callbackUrl = String(formData.get("callbackUrl") ?? "/onboarding");

  // Ask for the second factor only after the password is right, so a wrong password never
  // reveals whether an account has 2FA.
  if (!code) {
    const user = await prisma.user.findUnique({ where: { email } });

    if (
      user?.passwordHash &&
      !user.disabled &&
      (await bcrypt.compare(password, user.passwordHash))
    ) {
      if (await hasPendingEmailVerification(email)) {
        return {
          error: "Confirm your email before signing in.",
          // The form shows a way to send a fresh link: without it a lost email
          // would hold the user out until the first one expired.
          needsConfirmation: true as const,
        };
      }
      if (await isTwoFactorEnabled(user.id)) {
        return { needsCode: true as const };
      }
    }
  }

  try {
    await signIn("credentials", {
      email,
      password,
      code,
      redirectTo: callbackUrl,
    });
  } catch (error) {
    if (error instanceof AuthError) {
      return {
        error: code
          ? "Invalid code, or too many attempts. Try again in a few minutes."
          : "Invalid email or password",
        ...(code ? { needsCode: true as const } : {}),
      };
    }
    throw error;
  }
}

/**
 * Sends a fresh confirmation link to an address whose sign-in was held for
 * confirmation. Anyone can call it, so it answers the same way whether the
 * address exists, is already confirmed, or was just sent to — the form cannot
 * be used to find out which emails are registered. Only an address with a link
 * outstanding is sent anything, so this can never put a signed-in account on hold.
 */
export async function resendConfirmationAction(formData: FormData) {
  const email = String(formData.get("email") ?? "")
    .toLowerCase()
    .trim();
  const throttle = await authThrottle("resend");

  if (!throttle.ok) {
    return { error: "Too many attempts. Try again shortly." };
  }
  if (!emailDeliveryConfigured()) {
    return {
      message:
        "Email is not configured on this host, so there is nothing to confirm. Sign in with your password.",
    };
  }

  const perAddress = await rateLimitShared(
    `auth:resend:${email}`,
    3,
    10 * 60_000,
  );

  if (
    perAddress.ok &&
    EMAIL_PATTERN.test(email) &&
    (await hasPendingEmailVerification(email))
  ) {
    await issueEmailVerification(email, await requestOrigin());
  }

  return {
    message: "If that address still needs confirming, we sent a new link.",
  };
}

/** Finish a passkey sign-in: the browser's signed assertion is checked inside the provider. */
export async function passkeySignInAction(
  assertion: string,
  callbackUrl = "/onboarding",
) {
  const throttle = await authThrottle("passkey");

  if (!throttle.ok) return { error: "Too many attempts. Try again shortly." };

  try {
    await signIn("passkey", { assertion, redirectTo: callbackUrl });
  } catch (error) {
    if (error instanceof AuthError) {
      return { error: "That passkey could not be verified. Try again." };
    }
    throw error;
  }
}

export async function logoutAction() {
  // End the tracked session too, so a signed-out device cannot be replayed even if
  // the cookie was copied before it cleared. Legacy tokens have no row to revoke.
  try {
    const session = await auth();

    if (session?.user?.id && session.sessionId) {
      await revokeSession(session.user.id, session.sessionId);
    }
  } catch {
    // Sign-out must succeed even if the session registry is briefly unreachable.
  }

  await signOut({ redirectTo: "/" });
}

export async function githubSignInAction(formData?: FormData) {
  const callbackUrl = String(formData?.get("callbackUrl") ?? "/onboarding");

  await signIn("github", { redirectTo: callbackUrl });
}

export async function googleSignInAction(formData?: FormData) {
  const callbackUrl = String(formData?.get("callbackUrl") ?? "/onboarding");

  await signIn("google", { redirectTo: callbackUrl });
}

export async function oidcSignInAction(formData?: FormData) {
  const callbackUrl = String(formData?.get("callbackUrl") ?? "/onboarding");

  await signIn("oidc", { redirectTo: callbackUrl });
}
