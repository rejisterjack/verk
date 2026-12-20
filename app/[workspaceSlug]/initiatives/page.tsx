import { answerLinearUrl } from "@/lib/linear-url-pages";

/** `/{workspace}/initiatives`: Linear's initiatives list. Opens the first team's. */
export default async function LinearInitiativesUrl({
  params,
  searchParams,
}: {
  params: Promise<{ workspaceSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { workspaceSlug } = await params;

  await answerLinearUrl({ kind: "initiatives", workspaceSlug }, searchParams);
}
