"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { AuthError } from "@/lib/errors";
import { rateLimitShared } from "@/lib/rate-limit";
import { requireUser } from "@/lib/rbac";
import {
  approvePageReview,
  rejectPageReview,
  requestPageReview,
  resolvePageComment,
} from "@/lib/services/knowledge-governance";
import { createKnowledgeSpace } from "@/lib/services/knowledge-spaces";
import {
  addKnowledgePageComment,
  archiveKnowledgePage,
  createKnowledgePage,
  restoreKnowledgePageRevision,
} from "@/lib/services/knowledge-pages";
import { prisma } from "@/lib/db";

function principalFor(userId: string) {
  return { type: "user" as const, userId };
}

/** The editor's hidden anchor input carries JSON; anything unparsable is ignored. */
function parseAnchor(raw: FormDataEntryValue | null) {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as {
      quote?: unknown;
      prefix?: unknown;
      suffix?: unknown;
    };

    return typeof parsed.quote === "string"
      ? (parsed as { quote: string; prefix?: string; suffix?: string })
      : null;
  } catch {
    return null;
  }
}

export async function createSpaceAction(
  workspaceSlug: string,
  formData: FormData,
) {
  const user = await requireUser();
  const membership = await prisma.workspaceMember.findFirst({
    where: { userId: user.id!, workspace: { slug: workspaceSlug } },
    include: { workspace: { select: { id: true } } },
  });

  if (!membership) redirect("/login");
  const space = await createKnowledgeSpace(
    membership.workspace.id,
    principalFor(user.id!),
    membership.role,
    {
      name: String(formData.get("name") ?? ""),
      description: String(formData.get("description") ?? ""),
      visibility:
        formData.get("visibility") === "RESTRICTED"
          ? "RESTRICTED"
          : "WORKSPACE",
      teamId: (formData.get("teamId") as string | null) || null,
    },
  );

  revalidatePath(`/w/${workspaceSlug}/knowledge`);
  redirect(`/w/${workspaceSlug}/knowledge/spaces/${space.id}`);
}

export async function createPageAction(
  workspaceSlug: string,
  spaceId: string,
  formData: FormData,
) {
  const user = await requireUser();
  const page = await createKnowledgePage(user.id!, principalFor(user.id!), {
    spaceId,
    title: String(formData.get("title") ?? ""),
    parentId: (formData.get("parentId") as string | null) || null,
    templateId: (formData.get("templateId") as string | null) || null,
  });

  redirect(`/w/${workspaceSlug}/knowledge/pages/${page!.id}`);
}

export async function archivePageAction(
  workspaceSlug: string,
  spaceId: string,
  formData: FormData,
) {
  const user = await requireUser();

  await archiveKnowledgePage(
    user.id!,
    principalFor(user.id!),
    String(formData.get("pageId") ?? ""),
  );
  revalidatePath(`/w/${workspaceSlug}/knowledge/spaces/${spaceId}`);
  redirect(`/w/${workspaceSlug}/knowledge/spaces/${spaceId}`);
}

export async function addPageCommentAction(
  workspaceSlug: string,
  pageId: string,
  formData: FormData,
) {
  const user = await requireUser();
  const commentLimit = await rateLimitShared(
    `knowledge:comment:${user.id}`,
    20,
    60_000,
  );

  if (!commentLimit.ok) {
    throw new AuthError(
      "Too many comments. Try again shortly.",
      "RATE_LIMITED",
      429,
    );
  }

  await addKnowledgePageComment(
    user.id!,
    principalFor(user.id!),
    pageId,
    String(formData.get("body") ?? ""),
    (formData.get("parentId") as string | null) || null,
    parseAnchor(formData.get("anchor")),
  );
  revalidatePath(`/w/${workspaceSlug}/knowledge/pages/${pageId}`);
}

export async function restorePageRevisionAction(
  workspaceSlug: string,
  pageId: string,
  formData: FormData,
) {
  const user = await requireUser();

  await restoreKnowledgePageRevision(
    user.id!,
    principalFor(user.id!),
    pageId,
    String(formData.get("revisionId") ?? ""),
  );
  revalidatePath(`/w/${workspaceSlug}/knowledge/pages/${pageId}`);
}

export async function requestReviewAction(
  workspaceSlug: string,
  pageId: string,
  formData: FormData,
) {
  const user = await requireUser();
  const reviewerIds = [
    ...new Set(
      formData
        .getAll("reviewerIds")
        .map((value) => String(value).trim())
        .filter(Boolean),
    ),
  ];

  await requestPageReview(
    user.id!,
    principalFor(user.id!),
    pageId,
    reviewerIds,
  );
  revalidatePath(`/w/${workspaceSlug}/knowledge/pages/${pageId}`);
}

export async function decideReviewAction(
  workspaceSlug: string,
  pageId: string,
  formData: FormData,
) {
  const user = await requireUser();
  const decision = String(formData.get("decision") ?? "");
  const reviewId = String(formData.get("reviewId") ?? "");
  const note = (formData.get("note") as string | null) ?? undefined;

  if (decision === "APPROVED") {
    await approvePageReview(
      user.id!,
      principalFor(user.id!),
      pageId,
      reviewId,
      note,
    );
  } else {
    await rejectPageReview(
      user.id!,
      principalFor(user.id!),
      pageId,
      reviewId,
      note,
    );
  }
  revalidatePath(`/w/${workspaceSlug}/knowledge/pages/${pageId}`);
}

export async function resolveCommentAction(
  workspaceSlug: string,
  pageId: string,
  formData: FormData,
) {
  const user = await requireUser();

  await resolvePageComment(
    user.id!,
    principalFor(user.id!),
    String(formData.get("commentId") ?? ""),
    formData.get("reopen") === "1",
  );
  revalidatePath(`/w/${workspaceSlug}/knowledge/pages/${pageId}`);
}
