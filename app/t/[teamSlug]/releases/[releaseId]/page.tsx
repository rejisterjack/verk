import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireTeamBySlug } from "@/lib/rbac";
import { issueKeyFor } from "@/lib/team-key";
import { listMembers } from "@/lib/services/members";
import {
  releaseDetail,
  saveReleaseNote,
  updateRelease,
} from "@/lib/services/releases";
import { MarkdownBody } from "@/components/markdown-body";
import { SubmitButton as Button } from "@/components/submit-button";

const field =
  "mt-1 block w-full rounded-md border border-separator bg-surface px-2 py-1.5 text-[13px] text-foreground";
const panel = "rounded-xl border border-separator bg-overlay p-4 shadow-sm";
const day = (date: Date | null) => date?.toISOString().slice(0, 10) ?? "";

export default async function ReleasePage({
  params,
}: {
  params: Promise<{ teamSlug: string; releaseId: string }>;
}) {
  const { teamSlug, releaseId } = await params;
  const context = await requireTeamBySlug(teamSlug).catch(() => notFound());
  const teamId = context.team.id;
  const [row, members] = await Promise.all([
    releaseDetail(teamId, releaseId, {
      userId: context.user.id,
      role: context.membership.role,
    }).catch((err) => {
      if (err?.status === 404) notFound();
      throw err;
    }),
    listMembers(teamId),
  ]);
  const pipelineId = row.pipelineId;
  const base = "/t/" + teamSlug + "/releases";
  async function actor() {
    const active = await requireTeamBySlug(teamSlug);
    if (active.team.id !== teamId) notFound();
    return { role: active.membership.role, userId: active.user.id };
  }
  async function save(data: FormData) {
    "use server";
    const revision = Number(data.get("revision"));
    const input = data.has("archive")
      ? { revision, archived: data.get("archive") === "true" }
      : {
          revision,
          name: data.get("name"),
          description: data.get("description"),
          ownerId: data.get("ownerId") || null,
          stageId: data.get("stageId") || undefined,
          commitSha: data.get("commitSha") || null,
          version: data.get("version") || null,
          startDate: data.get("startDate") || null,
          targetDate: data.get("targetDate") || null,
        };
    await updateRelease(teamId, releaseId, input, await actor());
    redirect(base + "/" + releaseId);
  }
  async function note(data: FormData) {
    "use server";
    if (!pipelineId) notFound();
    const who = await actor();
    const current = await releaseDetail(teamId, releaseId, who);
    const id = String(data.get("id") ?? "") || null;
    if (
      current.archivedAt ||
      current.pipelineId !== pipelineId ||
      (id && !current.notes.some((n) => n.noteId === id))
    )
      notFound();
    const input = data.has("archive")
      ? { archived: data.get("archive") === "true" }
      : { title: data.get("title"), content: data.get("content") };
    await saveReleaseNote(
      teamId,
      pipelineId,
      id,
      {
        ...input,
        ...(id
          ? { revision: Number(data.get("revision")) }
          : { releaseIds: [releaseId] }),
      },
      who,
    );
    redirect(base + "/" + releaseId);
  }
  return (
    <main className="mx-auto w-full max-w-5xl space-y-5 px-4 py-6 text-[13px]">
      <Link href={base} className="text-muted hover:text-foreground">
        ← Releases
      </Link>
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">{row.name}</h1>
          <p className="mt-1 text-muted">
            {row.pipeline?.name} · {row.stage?.name}{" "}
            {row.archivedAt ? "· Archived" : ""}
          </p>
        </div>
        <form action={save}>
          <input name="revision" type="hidden" value={row.revision} />
          <input name="archive" type="hidden" value={String(!row.archivedAt)} />
          <Button size="sm" type="submit" variant="secondary">
            {row.archivedAt ? "Restore release" : "Archive release"}
          </Button>
        </form>
      </header>
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_19rem]">
        <div className="min-w-0 space-y-4">
          <section className={panel}>
            <h2 className="mb-3 font-semibold">Release details</h2>
            <form action={save}>
              <input type="hidden" name="revision" value={row.revision} />
              <fieldset
                disabled={!!row.archivedAt}
                className="grid gap-3 sm:grid-cols-2"
              >
                <label>
                  Name
                  <input
                    className={field}
                    name="name"
                    defaultValue={row.name}
                    maxLength={120}
                    required
                  />
                </label>
                <label>
                  Version
                  <input
                    className={field}
                    name="version"
                    defaultValue={row.version ?? ""}
                  />
                </label>
                <label>
                  Owner
                  <select
                    name="ownerId"
                    className={field}
                    defaultValue={row.ownerId ?? ""}
                  >
                    <option value="">Unassigned</option>
                    {members.map((m) => (
                      <option key={m.userId} value={m.userId}>
                        {m.user.name ?? m.user.email}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Stage
                  <select
                    name="stageId"
                    className={field}
                    defaultValue={row.stageId ?? ""}
                  >
                    {row.pipeline?.stages.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Start date
                  <input
                    className={field}
                    type="date"
                    name="startDate"
                    defaultValue={day(row.startDate)}
                  />
                </label>
                <label>
                  Target date
                  <input
                    className={field}
                    type="date"
                    name="targetDate"
                    defaultValue={day(row.targetDate)}
                  />
                </label>
                <label className="sm:col-span-2">
                  Commit SHA
                  <input
                    className={field + " font-mono"}
                    name="commitSha"
                    defaultValue={row.commitSha ?? ""}
                    pattern="[a-fA-F0-9]{7,64}"
                  />
                </label>
                <label className="sm:col-span-2">
                  Description
                  <textarea
                    className={field}
                    name="description"
                    defaultValue={row.description}
                    rows={3}
                  />
                </label>
                {!row.archivedAt && (
                  <div>
                    <Button type="submit" size="sm">
                      Save changes
                    </Button>
                  </div>
                )}
              </fieldset>
            </form>
          </section>
          <section className={panel + " space-y-3"}>
            <h2 className="font-semibold">Release notes</h2>
            {row.notes.map(({ note: n }) => (
              <article
                id={n.id}
                key={n.id}
                className="space-y-2 border-t border-separator pt-3"
              >
                <h3 className="font-medium">
                  {n.title}
                  {n.archivedAt ? " · Archived" : ""}
                </h3>
                <p className="text-xs text-muted">
                  {n.author?.name ?? n.author?.email ?? "Automatic draft"} ·{" "}
                  {day(n.updatedAt)} · {n.releases.length} release(s)
                </p>
                {!n.archivedAt && (
                  <MarkdownBody text={n.content} teamSlug={teamSlug} />
                )}
                {!row.archivedAt && (
                  <details>
                    <summary className="cursor-pointer text-muted">
                      {n.archivedAt ? "Restore" : "Edit or archive"}
                    </summary>
                    <form action={note} className="mt-2 space-y-2">
                      <input type="hidden" name="id" value={n.id} />
                      <input type="hidden" name="revision" value={n.revision} />
                      {!n.archivedAt && (
                        <>
                          <label>
                            Title
                            <input
                              className={field}
                              name="title"
                              defaultValue={n.title}
                            />
                          </label>
                          <label>
                            Markdown
                            <textarea
                              className={field}
                              rows={6}
                              name="content"
                              defaultValue={n.content}
                            />
                          </label>
                          <Button type="submit" size="sm">
                            Save note
                          </Button>
                        </>
                      )}
                      <button
                        className="ml-2 text-muted hover:text-foreground"
                        type="submit"
                        name="archive"
                        value={String(!n.archivedAt)}
                      >
                        {n.archivedAt ? "Restore note" : "Archive note"}
                      </button>
                    </form>
                  </details>
                )}
              </article>
            ))}
            {!row.archivedAt && pipelineId && (
              <details open={!row.notes.length}>
                <summary className="cursor-pointer text-accent">
                  Write release notes
                </summary>
                <form action={note} className="mt-3 space-y-3">
                  <label>
                    Title
                    <input
                      className={field}
                      name="title"
                      defaultValue={row.name}
                      required
                    />
                  </label>
                  <label>
                    Markdown
                    <textarea
                      className={field}
                      name="content"
                      rows={5}
                      required
                    />
                  </label>
                  <Button type="submit" size="sm">
                    Add note
                  </Button>
                </form>
              </details>
            )}
          </section>
        </div>
        <aside className="min-w-0 space-y-4">
          {row.rolloverPending && <p className={panel}>Unfinished issues will move when the next release is available in this pipeline.</p>}
          {row.deliveries.length>0 && <section className={panel}>
            <h2 className="mb-3 font-semibold">Deployments</h2>
            <ol className="divide-y divide-separator">{row.deliveries.map(item=>
              <li key={item.id} className="space-y-1 break-words py-2 text-xs">
                <p>{item.environment} · {item.status} · {item.outcome.replaceAll("_"," ")}</p>
                <p className="text-muted">{item.provider} · {item.repository} · <code>{item.commitSha.slice(0,12)}</code></p>
                <time dateTime={item.occurredAt.toISOString()}>{item.occurredAt.toISOString().slice(0,16).replace("T"," ")} UTC</time>
              </li>)}</ol>
          </section>}
          <section className={panel}>
            <h2 className="mb-3 font-semibold">Issues ({row.issues.length})</h2>
            {row.issues.map(({ issue }) => (
              <Link
                className="block border-t border-separator py-2 hover:text-accent"
                key={issue.id}
                href={"/t/" + teamSlug + "/issues/" + issue.number}
              >
                <span className="font-mono text-xs text-muted">
                  {issueKeyFor(context.team, issue.number)}
                </span>{" "}
                {issue.title}
              </Link>
            ))}
            {!row.issues.length && (
              <p className="text-muted">
                Select this release on an issue to link it.
              </p>
            )}
          </section>
          <section className={panel}>
            <h2 className="mb-3 font-semibold">History</h2>
            <ol className="space-y-3">
              {row.history.map((h) => (
                <li className="break-words" key={h.id}>
                  <div className="font-medium capitalize">
                    {h.action.replaceAll(".", " ").replaceAll("_", " ")}
                  </div>
                  <div className="text-xs text-muted">
                    {h.actor?.name ?? h.actor?.email ?? "System"} ·{" "}
                    {h.createdAt.toISOString().slice(0, 16).replace("T", " ")}{" "}
                    UTC
                  </div>
                  <details className="mt-1 text-xs text-muted">
                    <summary className="cursor-pointer">Changes</summary>
                    <pre className="whitespace-pre-wrap break-all">
                      {JSON.stringify(h.entries, null, 2)}
                    </pre>
                  </details>
                </li>
              ))}
            </ol>
          </section>
        </aside>
      </div>
    </main>
  );
}
