import type { Metadata } from "next";

import { cookies } from "next/headers";
import { notFound } from "next/navigation";

import { MarkdownBody } from "@/components/markdown-body";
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
      <div className="mx-auto max-w-md space-y-4 px-4 py-16">
        <h1 className="text-[16px] font-semibold text-foreground">
          This link is protected
        </h1>
        {error === "passcode" ? (
          <p
            className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-[12px] text-foreground"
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
            className="h-9 min-w-0 flex-1 rounded-md border border-separator bg-background px-3 text-[13px] text-foreground"
            name="passcode"
            type="password"
          />
          <button
            className="h-9 rounded-md bg-accent px-3 text-[13px] font-medium text-white"
            type="submit"
          >
            Open
          </button>
        </form>
      </div>
    );
  }

  // Count an access only when content is actually served.
  void recordShareAccess(link.id);

  return (
    <div className="mx-auto max-w-3xl space-y-4 px-4 py-10">
      <p className="text-[11px] uppercase tracking-wider text-muted">
        Shared page · read-only
      </p>
      <h1 className="text-[22px] font-semibold tracking-tight text-foreground">
        {link.document.title}
      </h1>
      {link.document.body ? (
        <div className="rounded-lg border border-separator bg-background p-5">
          <MarkdownBody text={link.document.body} />
        </div>
      ) : (
        <p className="italic text-[13px] text-muted">No content yet.</p>
      )}
    </div>
  );
}
