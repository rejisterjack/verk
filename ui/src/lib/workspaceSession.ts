import { onlineManager, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { apiFetch, type Team, type User, VerkApiError } from "./api";

type Session = { user: User; teams: Team[]; workspaces: { id: string }[] };
const freshFor = 10_000;

export function temporaryFailure(error: unknown) {
  if (error instanceof VerkApiError) {
    return error.code !== "WORKSPACE_MOVED" && [408, 429, 500, 502, 503, 504].includes(error.status);
  }
  return error instanceof TypeError || (error instanceof DOMException && error.name === "TimeoutError");
}

export function reconnectDelay(attempt: number, error: unknown) {
  const retryAfter = error instanceof VerkApiError ? error.retryAfterSeconds ?? 0 : 0;
  return Math.min(2_147_483_647, Math.max(retryAfter * 1000, Math.min(30_000, 1000 * 2 ** attempt)));
}

async function readSession(signal: AbortSignal) {
  // A socket can remain open after sleep even if the provider stops responding.
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal.addEventListener("abort", abort, { once: true });
  const deadline = window.setTimeout(abort, 30_000);
  try {
    return await apiFetch<Session>("/api/auth/me", { cache: "no-store", signal: controller.signal });
  } catch (error) {
    if (!(error instanceof VerkApiError) && controller.signal.aborted && !signal.aborted) {
      throw new DOMException("Workspace timeout", "TimeoutError");
    }
    throw error;
  } finally {
    clearTimeout(deadline);
    signal.removeEventListener("abort", abort);
  }
}

export function useWorkspaceSession() {
  const client = useQueryClient();
  const online = useSyncExternalStore(onlineManager.subscribe, () => onlineManager.isOnline());
  const session = useQuery({
    queryKey: ["me"],
    queryFn: ({ signal }) => readSession(signal),
    staleTime: freshFor,
    refetchOnWindowFocus: false,
    refetchOnReconnect: query => {
      const error = query.state.error;
      return !error || (temporaryFailure(error) && !(error instanceof VerkApiError && error.retryAfterSeconds))
        ? "always" : false;
    },
    // Schedule only failed reads. Manual retry can run immediately during backoff.
    retry: false,
  });
  const { dataUpdatedAt, error, errorUpdateCount, refetch, isFetching, isPaused, isSuccess } = session;
  const failures = useRef(0);
  const recoverable = temporaryFailure(error);
  const denied = error instanceof VerkApiError &&
    (error.status === 401 || error.status === 403 || error.code === "WORKSPACE_MOVED");

  useEffect(() => {
    if (denied) {
      // Never reopen an expired session from cache if the next attempt is offline.
      if (client.getQueryData(["me"])) client.removeQueries({ queryKey: ["me"], exact: true });
      failures.current = 0;
      return;
    }
    if (isSuccess && !isPaused && !isFetching) {
      if (failures.current) {
        failures.current = 0;
        // Refresh reads that failed during the outage. Never resubmit writes.
        void client.refetchQueries({
          type: "active",
          predicate: query => query.queryKey[0] !== "me" && temporaryFailure(query.state.error),
        }, { cancelRefetch: false });
      }
      return;
    }
    if (!recoverable || isFetching || isPaused) return;
    const timer = window.setTimeout(() => {
      void refetch({ cancelRefetch: false });
    }, reconnectDelay(failures.current++, error));
    return () => window.clearTimeout(timer);
  }, [client, denied, error, errorUpdateCount, isFetching, isPaused, isSuccess, recoverable, refetch]);

  useEffect(() => {
    // Some desktop WebViews regain focus after sleep without a visibilitychange.
    const wake = () => {
      if (document.hidden || isPaused || isFetching || (error && !recoverable)) return;
      if (error instanceof VerkApiError && error.retryAfterSeconds) return;
      if (recoverable || Date.now() - dataUpdatedAt >= freshFor) {
        void refetch({ cancelRefetch: false });
      }
    };
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("focus", wake);
    window.addEventListener("pageshow", wake);
    return () => {
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("focus", wake);
      window.removeEventListener("pageshow", wake);
    };
  }, [dataUpdatedAt, error, isFetching, isPaused, recoverable, refetch]);

  const data = error && !recoverable ? undefined : session.data;
  return {
    data, error, recoverable, isFetching, isPaused: isPaused || (!online && !denied),
    retry: () => void refetch({ cancelRefetch: false }),
  };
}

export type WorkspaceSession = ReturnType<typeof useWorkspaceSession>;
