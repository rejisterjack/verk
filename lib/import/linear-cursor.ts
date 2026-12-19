import type { LinearConnection } from "./linear-pages";

/** Refuse malformed cursors. A partial page must never be mistaken for the final page. */
export function nextLinearCursor(
  page: Pick<LinearConnection<unknown>, "pageInfo">,
  seen: Set<string>,
): string | undefined {
  if (!page.pageInfo?.hasNextPage) return undefined;
  const cursor = page.pageInfo.endCursor;

  if (!cursor || seen.has(cursor))
    throw new Error("Linear returned a missing or repeated page cursor");
  seen.add(cursor);

  return cursor;
}
