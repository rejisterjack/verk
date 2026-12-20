import { answerLinearUrl } from "@/lib/linear-url-pages";

/** `/{workspace}/cycle/{name-slug-id}`: Linear's cycle URL, redirected to the team's cycle page. */
export default async function LinearCycleUrl({
  params,
  searchParams,
}: {
  params: Promise<{ workspaceSlug: string; cycle: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { workspaceSlug, cycle } = await params;

  await answerLinearUrl(
    { kind: "cycle", workspaceSlug, segment: cycle },
    searchParams,
  );
}
