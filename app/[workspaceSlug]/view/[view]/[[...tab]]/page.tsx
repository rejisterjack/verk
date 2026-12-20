import { answerLinearUrl } from "@/lib/linear-url-pages";

/**
 * `/{workspace}/view/{name-slug-id}`: Linear's saved view. Opens the issue list with that
 * view — only for the view's owner or while it is shared.
 */
export default async function LinearViewUrl({
  params,
  searchParams,
}: {
  params: Promise<{ workspaceSlug: string; view: string; tab?: string[] }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { workspaceSlug, view, tab } = await params;

  await answerLinearUrl(
    { kind: "view", workspaceSlug, segment: view, tab: tab?.[0] },
    searchParams,
  );
}
