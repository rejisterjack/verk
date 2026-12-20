import { answerLinearUrl } from "@/lib/linear-url-pages";

/** `/{workspace}/document/{title-slug-id}`: Linear's document page. Opens the team doc. */
export default async function LinearDocumentUrl({
  params,
  searchParams,
}: {
  params: Promise<{ workspaceSlug: string; doc: string; tab?: string[] }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { workspaceSlug, doc, tab } = await params;

  await answerLinearUrl(
    { kind: "document", workspaceSlug, segment: doc, tab: tab?.[0] },
    searchParams,
  );
}
