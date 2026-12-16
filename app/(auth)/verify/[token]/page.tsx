import type { Metadata } from "next";

import NextLink from "next/link";

import { VerkIcon } from "@/components/verk-logo";
import { completeEmailVerification } from "@/lib/services/email-verification";

export const metadata: Metadata = { title: "Verify email" };

export default async function VerifyEmailPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const confirmed = token ? await completeEmailVerification(token) : false;

  return (
    <div className="mx-auto w-full max-w-[420px] rounded-xl border border-separator bg-overlay p-6 shadow-xl sm:p-8">
      <VerkIcon glow={false} size={44} />
      <div className="mt-5">
        <h1 className="font-display text-3xl font-semibold tracking-tight text-foreground">
          {confirmed
            ? "Email confirmed"
            : "This link is invalid or was already used"}
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-muted">
          {confirmed
            ? "Your email address has been verified. You can sign in now."
            : "Ask for a new confirmation link if you still need to confirm your address."}
        </p>
      </div>
      <NextLink
        className="mt-6 inline-flex h-11 w-full items-center justify-center rounded-md bg-accent px-4 text-sm font-semibold text-accent-foreground transition-opacity hover:opacity-95"
        href="/login"
      >
        Log in
      </NextLink>
    </div>
  );
}
