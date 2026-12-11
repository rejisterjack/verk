import { QueryClient } from "@tanstack/react-query";

import { ApiError } from "@/lib/api-fetch";

/**
 * TanStack Query cache for one browser tab. Server components own a page's
 * first paint; queries cover the panels that change while the page is open.
 */
export function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // Fresh for a short while, so remounting a panel doesn't refetch.
        staleTime: 15_000,
        // Retry once, but never a 4xx: the answer won't change.
        retry: (count, error) =>
          !(
            error instanceof ApiError &&
            error.status >= 400 &&
            error.status < 500
          ) && count < 1,
        refetchOnWindowFocus: true,
      },
      mutations: { retry: 0 },
    },
  });
}
