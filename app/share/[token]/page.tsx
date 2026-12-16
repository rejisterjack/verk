import type { Metadata } from "next";

import { cookies, headers } from "next/headers";
import { notFound } from "next/navigation";

import { MarkdownBody } from "@/components/markdown-body";
import { auth } from "@/lib/auth";
import { rateLimitShared } from "@/lib/rate-limit";
import {
  getLiveShareLink,
  recordShareAccess,
} from "@/lib/services/knowledge-governance";
import { SHARE_SESSION_COOKIE, openShareSession } from "@/lib/share-session";

/** Shared pages are never indexed. */
export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

/**
 * The public share view. The workspace must have sharing enabled and the link must be
 * live (not revoked/expired). Passcodes travel only through the POST /session route and
 * a solved passcode is remembered in a signed, HttpOnly, link-scoped cookie — the token
 * URL itself never carries the passcode. Commenting through a link requires a signed-in
 * user.
 */
export default async function SharedPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const { token } = await params;
  const { error } = await searchParams;

  // Token-enumeration throttle: page views are limited per IP + token prefix.
  // Passcode guesses have their own stricter bucket on the session route.
  const ip =
    (await headers()).get("x-forwarded-for")?.split(",")[0]?.trim() ??
    "unknown";
  const viewLimit = await rateLimitShared(
    `share:view:${token.slice(0, 12)}:${ip}`,
    30,
    60_000,
  );

  if (!viewLimit.ok) {
    return (
      <main className="flex min-h-screen items-center justify-center px-4 py-16">
        <div className="w-full max-w-md rounded-xl border border-separator bg-overlay p-6 shadow-md">
          <h1 className="text-[16px] font-semibold text-foreground">
            Too many requests
          </h1>
          <p className="mt-2 text-[13px] text-muted">
            This link is being opened too often. Try again in a minute.
          </p>
        </div>
      </main>
    );
  }
  const link = await getLiveShareLink(token);

  if (!link) notFound();

  const store = await cookies();
  const sessionOk = openShareSession(
    store.get(SHARE_SESSION_COOKIE)?.value,
    link.id,
  );
  const needsPasscode = Boolean(link.passcodeHash) && !sessionOk;

  if (needsPasscode) {
    return (
      <main className="flex min-h-screen items-center justify-center px-4 py-16">
        <div className="w-full max-w-md space-y-4 rounded-xl border border-separator bg-overlay p-6 shadow-md">
          <h1 className="text-[16px] font-semibold text-foreground">
            This link is protected
          </h1>
          {error === "passcode" ? (
            <p
              className="rounded-md border border-warning/40 bg-warning-soft px-3 py-2 text-[12px] text-warning-soft-foreground"
              role="alert"
            >
              That passcode didn&apos;t work. Try again.
            </p>
          ) : null}
          <form
            action={`/share/${encodeURIComponent(token)}/session`}
            className="flex items-center gap-2"
            method="POST"
          >
            <input
              aria-label="Passcode"
              autoComplete="off"
              className="h-9 min-w-0 flex-1 rounded-md border border-separator bg-field-background px-3 text-[13px] text-foreground"
              name="passcode"
              type="password"
            />
            <button
              className="h-9 rounded-md bg-accent px-3 text-[13px] font-medium text-accent-foreground"
              type="submit"
            >
              Open
            </button>
          </form>
        </div>
      </main>
    );
  }

  // Count an access only when content is actually served.
  void recordShareAccess(link.id);
  const session = await auth();

  return (
    <main className="mx-auto max-w-3xl space-y-4 px-4 py-10">
      <p className="font-mono text-[11px] uppercase tracking-wider text-muted">
        Shared page · read-only
      </p>
      <h1 className="font-display text-[24px] font-semibold tracking-tight text-foreground">
        {link.document.title}
      </h1>
      {link.document.body ? (
        <div className="rounded-xl border border-separator bg-overlay p-6 shadow-xs">
          <MarkdownBody text={link.document.body} />
        </div>
      ) : (
        <p className="italic text-[13px] text-muted">No content yet.</p>
      )}
      {link.scope === "COMMENT" ? (
        session?.user?.id ? (
          <form
            action={`/share/${encodeURIComponent(token)}/comment`}
            className="flex items-center gap-2"
            method="POST"
          >
            <input
              required
              aria-label="Add a comment"
              className="h-9 min-w-0 flex-1 rounded-md border border-separator bg-field-background px-3 text-[13px] text-foreground"
              name="body"
              placeholder="Add a comment…"
            />
            <button
              className="h-9 rounded-md bg-accent px-3 text-[12px] font-medium text-accent-foreground"
              type="submit"
            >
              Comment
            </button>
          </form>
        ) : (
          <p className="text-[12px] text-muted">
            <a className="text-accent hover:underline" href="/login">
              Sign in
            </a>{" "}
            to comment on this page.
          </p>
        )
      ) : null}
    </main>
  );
}
