import { type ReactNode } from "react";
import { VerkApiError } from "../lib/api";
import { type WorkspaceSession } from "../lib/workspaceSession";
import { Button } from "./UI";

const loadingText = {
  checking: "Checking your sign-in…",
  restoring: "Finding your workspace…",
  opening: "Opening your workspace…",
};

export function WorkspaceLoading({ phase }: { phase: keyof typeof loadingText }) {
  return (
    <main className="m-auto flex w-full max-w-sm flex-col items-center p-6 text-center text-foreground">
      <div className="flex items-center gap-3 text-[28px] font-semibold tracking-tight">
        <img src="/icon.svg" alt="" width="44" height="44" />
        Verk
      </div>
      <div aria-hidden="true" className="mt-7 h-[3px] w-52 max-w-full overflow-hidden rounded-md bg-accent/15">
        <div className="verk-loading-bar h-full rounded-md bg-accent" />
      </div>
      <p className="mt-4 text-[14px] leading-5 text-muted" role="status" aria-atomic="true">
        {loadingText[phase]}
      </p>
    </main>
  );
}

export function ConnectionBanner({ session }: { session: WorkspaceSession }) {
  if (!session.isPaused && !session.recoverable) return null;
  return <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 bg-warning-soft px-4 py-2 text-[13px] text-warning-soft-foreground">
    <span role="status">
      {session.isPaused ? "Offline. Verk will reconnect automatically." : "Reconnecting to your workspace…"}
      {" "}Changes may not save yet. Keep this window open.
    </span>
    {!session.isPaused && <Button variant="secondary" size="xs" disabled={session.isFetching} onClick={session.retry}>
      Retry now
    </Button>}
  </div>;
}

export function WorkspaceUnavailable({ session, children }: { session: WorkspaceSession; children?: ReactNode }) {
  const { error, isPaused, isFetching, recoverable, retry } = session;
  const api = error instanceof VerkApiError ? error : null;
  const moved = api?.code === "WORKSPACE_MOVED";
  if (!error && !isPaused) return <WorkspaceLoading phase="opening" />;
  const title = isPaused ? "You’re offline" : moved ? "Workspace moved"
    : api?.status === 401 ? "Sign in again" : api?.status === 403 ? "Workspace access denied"
    : recoverable ? "Reconnecting to your workspace…" : "Couldn’t open your workspace";
  const detail = isPaused ? "Verk will retry when the connection returns."
    : moved ? "Restart Verk to connect to the new workspace."
    : api?.status === 401 ? "Your session has ended. Sign in from the main Verk window."
    : api?.status === 403 ? "Check that you’re using the right account or ask a workspace admin for access."
    : api?.status === 429 ? "Too many requests. Verk will retry automatically."
    : recoverable ? "Verk will retry automatically. If this continues, check your internet connection."
    : "Check your connection and try again. If this continues, reopen Verk.";
  return <main className="m-auto flex max-w-md flex-col items-center gap-4 p-6 text-center">
    <div className="space-y-2" role="status">
      <h1 className="text-[18px] font-semibold">{title}</h1>
      <p className="text-[13px] text-muted">{detail}</p>
    </div>
    {!moved && !isPaused && <Button variant="primary" loading={isFetching} onClick={retry}>Try again</Button>}
    {children}
  </main>;
}
