import { answerLinearUrl } from "@/lib/linear-url-pages";

/**
 * `/{workspace}/issue/ENG-123` and `/{workspace}/issue/ENG-123/fix-login`: Linear's issue URL.
 * It only redirects to the canonical `/t/{team}/issues/{n}`; the key may be an old one, and a
 * Linear UUID or a Verk id in place of the identifier resolves through the crosswalk. The
 * query travels and the browser keeps the fragment.
 */
export default async function LinearIssueUrl({
  params,
  searchParams,
}: {
  params: Promise<{
    workspaceSlug: string;
    identifier: string;
    slug?: string[];
  }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { workspaceSlug, identifier, slug } = await params;

  await answerLinearUrl(
    { kind: "issue", workspaceSlug, identifier, slug: slug?.[0] },
    searchParams,
  );
}
