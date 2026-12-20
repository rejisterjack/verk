import { notFound, redirect } from "next/navigation";

import {
  shapePath,
  withQuery,
  type LinearShape,
  type QueryInput,
} from "@/lib/canonical-urls";
import { requireUserOrRedirect } from "@/lib/rbac";
import { resolveLinearShape } from "@/lib/services/canonical-urls";

/** What a page receives as `searchParams`: a promise of the query as an object. */
export type PageQuery = Promise<Record<string, string | string[] | undefined>>;

/**
 * Where a signed-out visitor comes back to after login: the same Linear-shaped URL, query
 * included, so the redirect they were owed still happens once they are signed in.
 */
export function loginCallback(path: string, query?: QueryInput): string {
  return `/login?callbackUrl=${encodeURIComponent(withQuery(path, query))}`;
}

/**
 * Answers a Linear-shaped URL for the person asking (D12). Every page under
 * `app/[workspaceSlug]` is its shape plus this one call: a signed-out visitor goes to login and
 * back to the same URL; a shape the actor may not open — an unknown workspace, an unknown key,
 * a source id nothing maps, a team they are not on — is a 404 that says none of which; a
 * permitted one is a 307 to the app's page with the query carried along. The fragment is kept
 * by the browser across a redirect whose Location has none (RFC 9110 §15.4), so a
 * `#comment-…` anchor survives without being named here.
 */
export async function answerLinearUrl(
  shape: LinearShape,
  searchParams: PageQuery | undefined,
): Promise<never> {
  const query = await (searchParams ?? Promise.resolve({}));
  const user = await requireUserOrRedirect(
    loginCallback(shapePath(shape), query),
  );
  const resolved = await resolveLinearShape(shape, user.id);

  if (resolved.status !== "ok") notFound();
  redirect(withQuery(resolved.path, query));
}
