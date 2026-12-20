import { answerLinearUrl } from "@/lib/linear-url-pages";

/**
 * `/{workspace}/initiative/{slug}[/...]`: Linear's initiative page. Verk has no initiative detail
 * page, so this opens the initiatives list.
 */
export default async function LinearInitiativeUrl({
  params,
  searchParams,
}: {
  params: Promise<{ workspaceSlug: string; rest: string[] }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { workspaceSlug, rest } = await params;

  await answerLinearUrl(
    { kind: "initiative", workspaceSlug, rest },
    searchParams,
  );
}
