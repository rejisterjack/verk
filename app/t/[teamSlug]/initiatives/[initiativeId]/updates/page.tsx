import {PlanningUpdatePreferences} from "@/components/planning-update-preferences";
import Link from "next/link";
import { notFound } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireTeamBySlug } from "@/lib/rbac";
import { roleAtLeast } from "@/lib/roles";
import { prisma } from "@/lib/db";
import {
  initiativeScope,
  initiativeUpdates,
  saveInitiativeUpdate,
} from "@/lib/services/initiative-updates";
const labels = {
  ON_TRACK: "On track",
  AT_RISK: "At risk",
  OFF_TRACK: "Off track",
};
const control =
  "rounded-md border border-separator bg-background px-3 py-2 text-sm";
export default async function InitiativeUpdatesPage({
  params,
}: {
  params: Promise<{ teamSlug: string; initiativeId: string }>;
}) {
  const { teamSlug, initiativeId } = await params;
  const session = await requireTeamBySlug(teamSlug, "MEMBER");
  const teamId = session.team.id;
  const actor = { role: session.membership.role, userId: session.user.id };
  const path = "/t/" + teamSlug + "/initiatives";
  const initiative = await prisma.initiative.findFirst({
    where: { id: initiativeId, ...(await initiativeScope(teamId, actor)) },
  });
  if (!initiative) notFound();
  const health = initiative.health;
  const updates = await initiativeUpdates(teamId, actor, {
    initiativeId,
    includeArchived: true,
  });
  async function save(data: FormData) {
    "use server";
    const member = await requireTeamBySlug(teamSlug, "MEMBER");
    if (member.team.id !== teamId) notFound();
    const archived = data.get("archived");
    await saveInitiativeUpdate(
      teamId,
      { role: member.membership.role, userId: member.user.id },
      {
        initiativeId,
        id: data.get("id") ?? undefined,
        expectedUpdatedAt: data.get("updatedAt") ?? undefined,
        ...(archived === null
          ? { body: data.get("body"), health: data.get("health"), isDiffHidden: data.has("hideDiff") }
          : { archived: archived === "yes" }),
      },
    );
    revalidatePath(path);
    revalidatePath(path + "/" + initiativeId + "/updates");
  }
  function identity(row: (typeof updates)[number]) {
    return (
      <>
        <input type="hidden" name="id" value={row.id} />
        <input
          type="hidden"
          name="updatedAt"
          value={row.updatedAt.toISOString()}
        />
      </>
    );
  }
  function editor(row?: (typeof updates)[number]) {
    return (
      <form action={save} className="space-y-3 py-2">
        {row && identity(row)}
        <label className="block">
          Health{" "}
          <select
            name="health"
            defaultValue={row?.health ?? health}
            className={control}
          >
            {Object.entries(labels).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          Update
          <textarea
            name="body"
            required
            rows={4}
            maxLength={5000}
            defaultValue={row?.body}
            className={control + " mt-1 block w-full"}
            placeholder="What changed, and what needs attention?"
          />
        </label>
        <label className="flex items-center gap-2 text-xs">
          <input type="checkbox" name="hideDiff" defaultChecked={row?.isDiffHidden} />
          Hide project changes for this update
        </label>
        <button className="rounded-md bg-accent px-3 py-2 font-medium text-accent-foreground">
          {row ? "Save changes" : "Post update"}
        </button>
      </form>
    );
  }
  function article(row: (typeof updates)[number]) {
    const canEdit =
      row.authorId === actor.userId ||
      (initiative?.teamId === teamId && roleAtLeast(actor.role, "ADMIN"));
    return (
      <article
        key={row.id}
        id={row.id}
        className="space-y-3 border-t border-separator py-5"
      >
        <header className="flex flex-wrap gap-2">
          <strong>{labels[row.health]}</strong>
          <span className="text-muted">
            {row.author.name || row.author.email} ·{" "}
            {row.createdAt.toLocaleDateString()}
            {row.editedAt ? " · Edited" : ""}
          </span>
        </header>
        <p className="whitespace-pre-wrap break-words">{row.body}</p>
        {!!row.diff?.projects.length && (
          <details className="text-xs text-muted">
            <summary className="cursor-pointer">Project changes ({row.diff.projects.length})</summary>
            <ul className="mt-2 space-y-1">
              {row.diff.projects.map(p => <li key={p.id}>
                {p.previousName && p.previousName !== p.name ? p.previousName + " to " : ""}{p.name}
                {" ? "}{p.from ?? "Added"} ? {p.to ?? "Removed"}
              </li>)}
            </ul>
          </details>
        )}
        {canEdit && (
          <div className="space-y-2">
            {!row.archivedAt && (
              <details>
                <summary className="cursor-pointer text-accent">
                  Edit update
                </summary>
                {editor(row)}
              </details>
            )}
            <form action={save}>
              {identity(row)}
              <button
                className="text-muted hover:underline"
                name="archived"
                value={row.archivedAt ? "no" : "yes"}
              >
                {row.archivedAt ? "Restore" : "Archive"}
              </button>
            </form>
          </div>
        )}
      </article>
    );
  }
  const archived = updates.filter((row) => row.archivedAt);
  return (
    <main className="mx-auto w-full max-w-3xl space-y-4 p-6 text-sm text-foreground">
      <Link className="text-muted hover:underline" href={path}>
        ← Initiatives
      </Link>
      <h1 className="text-xl font-semibold">{initiative.name}</h1>
      <h2 className="font-medium">Status updates · {labels[health]}</h2>
      <PlanningUpdatePreferences teamId={teamId} teamSlug={teamSlug} resource={{kind:"initiative",id:initiativeId}}/>
      <section className="rounded-lg border border-separator bg-surface p-4">
        {editor()}
      </section>
      {updates.filter((row) => !row.archivedAt).map(article)}
      {!!archived.length && (
        <details>
          <summary className="cursor-pointer text-muted">
            Archived ({archived.length})
          </summary>
          {archived.map(article)}
        </details>
      )}
    </main>
  );
}
