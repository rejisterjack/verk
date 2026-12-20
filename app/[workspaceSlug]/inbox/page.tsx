import { answerLinearUrl } from "@/lib/linear-url-pages";

/** `/{workspace}/inbox`: Linear's workspace inbox. The team shell hosts the workspace-wide feed. */
export default async function LinearInboxUrl({
  params,
  searchParams,
}: {
  params: Promise<{ workspaceSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { workspaceSlug } = await params;

  await answerLinearUrl({ kind: "inbox", workspaceSlug }, searchParams);
}
