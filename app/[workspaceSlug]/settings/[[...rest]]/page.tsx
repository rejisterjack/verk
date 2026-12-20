import { answerLinearUrl } from "@/lib/linear-url-pages";

/**
 * `/{workspace}/settings/...`: Linear's settings. Account pages open `/account`; a path that
 * names a team (`settings/teams/ENG/...`) opens that team's settings; `settings/workspace/...`
 * needs the workspace admin seat; everything else opens the first team's page of the same
 * name, or its settings home. A page the actor's role does not open is a 404 here, as it is
 * on the page itself.
 */
export default async function LinearSettingsUrl({
  params,
  searchParams,
}: {
  params: Promise<{ workspaceSlug: string; rest?: string[] }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { workspaceSlug, rest } = await params;

  await answerLinearUrl(
    { kind: "settings", workspaceSlug, rest: rest ?? [] },
    searchParams,
  );
}
