import { answerLinearUrl } from "@/lib/linear-url-pages";

/**
 * `/{workspace}/team/ENG`, `/{workspace}/team/ENG/board`, `/{workspace}/team/ENG/active/...`:
 * Linear's team URLs. They redirect to the matching `/t/{team}/...` page; an old key works
 * too, and the query travels with the redirect (the browser keeps the fragment).
 */
export default async function LinearTeamUrl({
  params,
  searchParams,
}: {
  params: Promise<{ workspaceSlug: string; teamKey: string; view?: string[] }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { workspaceSlug, teamKey, view } = await params;

  await answerLinearUrl(
    {
      kind: "team",
      workspaceSlug,
      teamKey,
      view: view?.[0],
      rest: view?.slice(1),
    },
    searchParams,
  );
}
