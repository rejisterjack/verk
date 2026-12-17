import { notFound, redirect } from "next/navigation";

import { documentPath, trailingId } from "@/lib/linear-urls";
import { requireUserOrRedirect } from "@/lib/rbac";
import { resolveDocumentForUser } from "@/lib/services/linear-urls";

/** `/{workspace}/document/{title-slug-id}`: Linear's document page. Opens the team doc. */
export default async function LinearDocumentUrl({
  params,
}: {
  params: Promise<{ workspaceSlug: string; doc: string; tab?: string[] }>;
}) {
  const { workspaceSlug, doc, tab } = await params;
  const docId = trailingId(doc);

  if (!docId) notFound();
  const user = await requireUserOrRedirect(
    `/login?callbackUrl=${encodeURIComponent(`/${workspaceSlug}/document/${doc}${tab ? `/${tab.join("/")}` : ""}`)}`,
  );
  const found = await resolveDocumentForUser(workspaceSlug, docId, user.id);

  if (!found) notFound();
  redirect(documentPath(found.teamSlug, docId));
}