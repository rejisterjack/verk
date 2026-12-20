import { answerLinearUrl } from "@/lib/linear-url-pages";

/**
 * `/{workspace}/my-issues[/assigned|created|subscribed|activity]`: Linear's personal issue
 * list. The team's layout provides navigation; results span all accessible teams in the
 * workspace.
 */
export default async function LinearMyIssuesUrl({
  params,
  searchParams,
}: {
  params: Promise<{ workspaceSlug: string; tab?: string[] }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { workspaceSlug, tab } = await params;

  await answerLinearUrl(
    { kind: "my-issues", workspaceSlug, tab: tab?.[0] },
    searchParams,
  );
}
