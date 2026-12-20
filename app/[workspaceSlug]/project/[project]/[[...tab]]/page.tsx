import { answerLinearUrl } from "@/lib/linear-url-pages";

/**
 * `/{workspace}/project/{name-slug-id}[/overview|issues|updates]`: Linear's project URL. The id
 * is the whole segment or the part after the slug; a Linear UUID resolves through the
 * crosswalk. Every tab opens the project page, with the query carried along.
 */
export default async function LinearProjectUrl({
  params,
  searchParams,
}: {
  params: Promise<{ workspaceSlug: string; project: string; tab?: string[] }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { workspaceSlug, project, tab } = await params;

  await answerLinearUrl(
    { kind: "project", workspaceSlug, segment: project, tab: tab?.[0] },
    searchParams,
  );
}
