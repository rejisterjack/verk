import { answerLinearUrl } from "@/lib/linear-url-pages";

/** `/{workspace}/projects[/all]`: Linear's workspace project list. Opens the first team's projects. */
export default async function LinearProjectsUrl({
  params,
  searchParams,
}: {
  params: Promise<{ workspaceSlug: string; rest?: string[] }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { workspaceSlug } = await params;

  await answerLinearUrl({ kind: "projects", workspaceSlug }, searchParams);
}
