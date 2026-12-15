import { redirect } from "next/navigation";

/**
 * `/t/{team}` has no screen of its own: the issue list is a team's front door, so a
 * bare team link lands there instead of on a 404. Membership is still checked by the
 * layout, so a visitor who is not on the team gets the same not-found as before.
 */
export default async function TeamIndexPage({
  params,
}: {
  params: Promise<{ teamSlug: string }>;
}) {
  const { teamSlug } = await params;

  redirect(`/t/${teamSlug}/issues`);
}
