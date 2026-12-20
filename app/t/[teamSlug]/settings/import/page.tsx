import { revalidatePath } from "next/cache";
import { AuthError } from "@/lib/errors";
import NextLink from "next/link";
import { notFound, redirect } from "next/navigation";

import { LinearExportPanel } from "@/components/linear-export-panel";
import { objectStorageKind } from "@/lib/object-storage";
import { ImportRunPanel } from "@/components/import-run-panel";
import { ImportApiForm } from "@/components/import-settings-forms";
import { SettingsHeader, SettingsPage } from "@/components/settings-page";
import { SettingsTabs } from "@/components/settings-tabs";
import { SubmitButton as Button } from "@/components/submit-button";
import { rateLimitShared } from "@/lib/rate-limit";
import { requireTeamBySlug } from "@/lib/rbac";
import * as importService from "@/lib/services/import";
import * as importRun from "@/lib/services/import-run";

export default async function ImportPage({
  params,
  searchParams,
}: {
  params: Promise<{ teamSlug: string }>;
  searchParams: Promise<{
    created?: string;
    total?: string;
    errors?: string;
    run?: string;
    notes?: string;
    authors?: string;
  }>;
}) {
  const { teamSlug } = await params;
  const query = await searchParams;
  let teamCtx;

  try {
    teamCtx = await requireTeamBySlug(teamSlug);
  } catch {
    notFound();
  }

  const teamId = teamCtx.team.id;
  async function currentUser(admin = false) {
    const fresh = await requireTeamBySlug(teamSlug, admin ? "ADMIN" : "MEMBER");
    if (fresh.team.id !== teamId) notFound();
    return { id: fresh.user.id, role: fresh.membership.role };
  }
  const role = teamCtx.membership.role;
  const importPath = `/t/${teamSlug}/settings/import`;
  const errorList = query.errors
    ? query.errors.split("\n").filter(Boolean)
    : [];

  async function importCsv(formData: FormData) {
    "use server";
    const { id: userId } = await currentUser();
    const file = formData.get("file");

    if (!(file instanceof File)) return;
    if (!(await rateLimitShared(`import:${teamId}`)).ok) {
      redirect(
        `/t/${teamSlug}/settings/import?errors=${encodeURIComponent("Too many requests")}`,
      );
    }
    if (file.size > 10 * 1024 * 1024)
      redirect(importPath + "?errors=CSV+exceeds+10+MB");
    let result;
    try {
      result = await importService.importLinearCsv(
        teamId,
        userId,
        await file.text(),
      );
    } catch (error) {
      const message =
        error instanceof Error &&
        /^(CSV must include|Invalid \w+At on)/.test(error.message)
          ? error.message
          : "Unable to import the CSV. Review the file and try again.";
      redirect(
        importPath + "?errors=" + encodeURIComponent(message.slice(0, 300)),
      );
    }
    const qs = new URLSearchParams({
      created: String(result.created),
      total: String(result.total),
    });

    if (result.errors.length) {
      qs.set("errors", result.errors.slice(0, 20).join("\n").slice(0, 1600));
    }
    redirect(`/t/${teamSlug}/settings/import?${qs.toString()}`);
  }

  async function startLinearImport(formData: FormData) {
    "use server";
    if (!(await rateLimitShared(`import:${teamId}`)).ok) {
      redirect(
        `${importPath}?errors=${encodeURIComponent("Too many requests")}`,
      );
    }
    try {
      const actor = await currentUser(true);
      await importRun.startImportRun(teamId, actor.id, actor.role, {
        apiKey: String(formData.get("apiKey") ?? ""),
        teamKey: String(formData.get("teamKey") ?? ""),
        dryRun: formData.get("dryRun") === "on",
        incremental: formData.get("incremental") === "on",
        inviteMembers: formData.get("inviteMembers") === "on",
        lifecycleRules: formData.get("lifecycleRules") === "on",
      });
    } catch (e) {
      redirect(
        `${importPath}?errors=${encodeURIComponent(
          e instanceof Error ? e.message : "Import failed",
        )}`,
      );
    }
    redirect(importPath);
  }

  // While a run is active its panel asks for the next step; each call does a few seconds of work.
  async function pollRun(runId: string) {
    "use server";
    await currentUser(true);
    const run = await importRun.runImportStep({ runId, teamId });
    return run ? importRun.importRunView(run) : null;
  }

  async function controlRun(
    runId: string,
    action: "pause" | "cancel" | "resume" | "retry" | "restart",
    key?: string,
  ) {
    "use server";
    const actor = await currentUser(true);
    try {
      if (
        typeof runId !== "string" ||
        !runId ||
        (key !== undefined && (typeof key !== "string" || key.length > 32768))
      )
        throw new AuthError("Invalid import request", "BAD_REQUEST", 400);
      const replacement = key?.trim()
        ? { apiKey: key, actorId: actor.id }
        : undefined;
      if (replacement && !(await rateLimitShared(`import:${teamId}`)).ok)
        return { error: "Too many requests. Try again later." };
      let selectedId = runId;
      switch (action) {
        case "pause":
          await importRun.pauseImportRun(teamId, runId, actor.role);
          break;
        case "cancel":
          await importRun.cancelImportRun(teamId, runId, actor.role);
          break;
        case "resume":
          await importRun.resumeImportRun(
            teamId,
            runId,
            actor.role,
            replacement,
          );
          break;
        case "retry":
          await importRun.retryImportRun(
            teamId,
            runId,
            actor.role,
            replacement,
          );
          break;
        case "restart":
          selectedId = (
            await importRun.restartImportRun(
              teamId,
              runId,
              actor.role,
              actor.id,
              key ?? "",
            )
          ).id;
          break;
        default:
          return { error: "Unknown import action." };
      }
      revalidatePath(importPath);
      return { id: selectedId };
    } catch (error) {
      return {
        error:
          error instanceof AuthError
            ? error.message
            : "Could not update the run. Check the Linear key and try again.",
      };
    }
  }

  async function review(form: FormData) {
    "use server";
    const actor = await currentUser(true);
    const runId = String(form.get("runId") ?? "");
    const search = new URLSearchParams({
      run: runId,
      notes: String(form.get("notes") ?? "0"),
    });
    try {
      await importRun.reviewImportException(
        teamId,
        runId,
        actor.role,
        actor.id,
        {
          id: String(form.get("id") ?? ""),
          revision: Number(form.get("revision")),
          resolved: form.get("decision") === "resolve",
          note: String(form.get("note") ?? ""),
          replay: form.has("replay"),
        },
      );
    } catch (error) {
      search.set(
        "errors",
        error instanceof AuthError
          ? error.message
          : "Unable to record the review.",
      );
    }
    revalidatePath(importPath);
    redirect(importPath + "?" + search.toString() + "#exceptions");
  }

  // Links an imported author to an account that already holds a seat. It attributes
  // history and grants nothing; the service refuses an account without a seat.
  async function matchAuthor(form: FormData) {
    "use server";
    const actor = await currentUser(true);
    const search = new URLSearchParams({ authors: String(form.get("authors") ?? "0") });

    if (selected) search.set("run", selected.id);
    try {
      await importRun.matchImportedAuthor(teamId, actor.role, actor.id, {
        id: String(form.get("id") ?? ""),
        userId: String(form.get("userId") ?? "") || null,
      });
    } catch (error) {
      search.set(
        "errors",
        error instanceof AuthError ? error.message : "Unable to match this author.",
      );
    }
    revalidatePath(importPath);
    redirect(importPath + "?" + search.toString() + "#import-authors");
  }

  // Records which version of a divergent record stands. The next import and the next
  // check read it; nothing is overwritten until then.
  async function decideItem(form: FormData) {
    "use server";
    const actor = await currentUser(true);
    const decision = form.get("decision");
    const search = new URLSearchParams({ run: String(form.get("runId") ?? "") });

    try {
      await importRun.decideReconciliationItem(
        teamId,
        String(form.get("runId") ?? ""),
        { id: actor.id, role: actor.role },
        {
          sourceId: String(form.get("sourceId") ?? ""),
          decision:
            decision === "take-source" ? "take-source" : "keep-local",
          note: String(form.get("note") ?? ""),
        },
      );
    } catch (error) {
      search.set(
        "errors",
        error instanceof AuthError
          ? error.message
          : "Unable to record this decision.",
      );
    }
    revalidatePath(importPath);
    redirect(importPath + "?" + search.toString() + "#reconciliation");
  }

  async function decideCutover(form: FormData) {
    "use server";
    const actor = await currentUser(true);
    const method = form.get("decision");
    if (method !== "approve" && method !== "hold") return;
    try {
      await importRun.recordCutoverDecision(teamId, actor, {
        checkpointId: String(form.get("checkpointId") ?? ""),
        revision: Number(form.get("revision")),
        note: String(form.get("note") ?? ""),
        approved: method === "approve",
      });
    } catch (error) {
      redirect(
        importPath +
          "?errors=" +
          encodeURIComponent(
            error instanceof AuthError
              ? error.message
              : "Could not record this decision.",
          ),
      );
    }
    revalidatePath(importPath);
    redirect(importPath + "#checkpoint");
  }
  const isAdmin = role === "ADMIN" || role === "OWNER";
  const runs = isAdmin ? await importRun.listImportRuns(teamId, 5) : [];
  // The last point at which the team was known to match Linear, for a cutover to be judged against.
  const checkpoints = isAdmin
    ? await importRun.listImportCheckpoints(teamId, 1)
    : [];
  const decision = checkpoints[0]?.decisions[0];
  // What the imports of this workspace left behind them: manifests and parked relationships.
  const [manifests, parked] = isAdmin
    ? await Promise.all([
        importRun.listImportManifests(teamId, 10),
        importRun.listParkedEdges(teamId, role),
      ])
    : [[], null];
  const selected =
    isAdmin && query.run
      ? ((await importRun.getImportRun(teamId, query.run)) ?? runs[0] ?? null)
      : (runs[0] ?? null);
  const authorPage = /^\d{1,6}$/.test(query.authors ?? "")
    ? Number(query.authors)
    : 0;
  const unmatched = isAdmin
    ? await importRun.listImportedAuthors(teamId, role, authorPage)
    : null;
  const accounts = isAdmin ? await importRun.listMatchableAccounts(teamId, role) : [];
  const authorLink = (page: number) =>
    importPath +
    "?authors=" +
    page +
    (selected ? "&run=" + encodeURIComponent(selected.id) : "") +
    "#import-authors";
  const notes = Math.min(
    100000,
    Math.max(0, Math.floor(Number(query.notes) || 0)),
  );
  const exceptions =
    isAdmin && selected
      ? await importRun.listImportExceptions(teamId, selected.id, role, notes)
      : [];
  // What the check of a finished run found diverging, for an admin to decide on.
  const divergences =
    isAdmin &&
    selected &&
    ["completed", "partial"].includes(selected.status)
      ? await importRun.listReconciliationItems(teamId, selected.id, role)
      : [];

  return (
    <SettingsPage width="md">
      <SettingsHeader
        description="Bring issues from Linear via CSV export or personal API key, or upload any generic CSV."
        title="Import from Linear"
      />
      <SettingsTabs
        tabs={[
          {
            label: "Linear",
            href: `/t/${teamSlug}/settings/import`,
            active: true,
          },
          {
            label: "CSV (Jira, GitHub, Asana…)",
            href: `/t/${teamSlug}/settings/import/csv`,
            active: false,
          },
        ]}
      />

      {checkpoints[0] ? (
        <section
          id="checkpoint"
          className="mb-6 space-y-2 rounded-xl border border-separator bg-overlay p-5 shadow-sm"
        >
          <h2 className="text-[14px] font-semibold text-foreground">
            Last checked against Linear
          </h2>
          <p className="text-[12px] text-muted">
            {new Date(checkpoints[0].checkedAt).toLocaleString()} ·{" "}
            {checkpoints[0].imported} of {checkpoints[0].sourceIssues} issues
            accounted for at this checkpoint. Later changes require a new
            comparison.
          </p>
          <h3 className="text-[13px] font-medium text-foreground">
            Cutover{" "}
            {decision
              ? decision.approved
                ? "approved for this checkpoint"
                : "on hold"
              : "awaiting review"}
          </h3>
          <p className="text-[12px] text-muted">
            Record a decision about this checkpoint. This does not redirect
            traffic or change Linear.
          </p>
          <form action={decideCutover} className="space-y-2">
            <input
              type="hidden"
              name="checkpointId"
              value={checkpoints[0].id}
            />
            <input
              type="hidden"
              name="revision"
              value={decision?.revision ?? 0}
            />
            <label className="block text-[13px] text-foreground">
              Decision note
              <textarea
                name="note"
                required
                maxLength={2000}
                rows={2}
                className="mt-1 block w-full rounded-md border border-separator bg-surface p-2"
              />
            </label>
            <div className="flex flex-wrap gap-2">
              <button
                type="submit"
                name="decision"
                value="hold"
                className="rounded-md border border-separator px-3 py-1 text-[13px] hover:bg-default"
              >
                Put on hold
              </button>
              {!decision?.approved && (
                <button
                  type="submit"
                  name="decision"
                  value="approve"
                  className="rounded-md bg-accent px-3 py-1 text-[13px] text-accent-foreground"
                >
                  Approve this checkpoint
                </button>
              )}
            </div>
          </form>
          {decision && (
            <details className="text-[12px] text-muted">
              <summary className="cursor-pointer">Recent decisions</summary>
              {checkpoints[0].decisions.map((row) => (
                <p
                  key={row.id}
                  className="mt-2 whitespace-pre-wrap break-words"
                >
                  {row.approved ? "Approved" : "On hold"} ·{" "}
                  {row.createdAt.toLocaleString()} · {row.reviewerId} ·{" "}
                  {row.note}
                </p>
              ))}
            </details>
          )}
        </section>
      ) : null}

      {selected ? (
        <ImportRunPanel
          canRetry={isAdmin}
          key={selected.id}
          control={controlRun}
          poll={pollRun}
          run={importRun.importRunView(selected, {
            approved:
              checkpoints[0]?.runId === selected.id &&
              Boolean(decision?.approved),
          })}
        />
      ) : null}

      {selected && (exceptions.length > 0 || notes > 0) ? (
        <details
          className="mb-6 rounded-lg border border-separator bg-surface p-4 text-sm"
          id="exceptions"
          open={notes > 0 || query.notes !== undefined}
        >
          <summary className="cursor-pointer font-medium">
            Migration exceptions
          </summary>
          <p className="mt-2 text-xs text-muted">
            Review notes record decisions. Only a new clean import can establish
            a checkpoint.
          </p>
          <ol className="mt-3 space-y-2" start={notes * 50 + 1}>
            {exceptions.slice(0, 50).map((row) => (
              <li key={row.id} className="break-words">
                <span className="text-muted">{row.stage} · </span>
                {row.message}
                <p className="mt-1 text-xs font-medium">
                  {row.resolvedAt ? "Resolved" : "Open"}
                  {row.replayRequestedAt && !row.resolvedAt
                    ? " · marked for replay"
                    : ""}
                </p>
                {row.reviews.map((entry) => (
                  <p className="mt-1 text-xs text-muted" key={entry.id}>
                    {entry.resolved ? "Resolved" : "Reopened"} ·{" "}
                    {entry.createdAt.toISOString().slice(0, 10)} · {entry.note}
                  </p>
                ))}
                {["partial", "failed", "completed", "cancelled"].includes(
                  selected.status,
                ) && (
                  <form
                    action={review}
                    className="my-2 flex flex-wrap items-center gap-2"
                  >
                    <input type="hidden" name="runId" value={selected.id} />
                    <input type="hidden" name="notes" value={notes} />
                    <input type="hidden" name="id" value={row.id} />
                    <input type="hidden" name="revision" value={row.revision} />
                    <input
                      type="hidden"
                      name="decision"
                      value={row.resolvedAt ? "reopen" : "resolve"}
                    />
                    <input
                      className="min-w-40 flex-1 rounded-md border border-separator bg-background px-2 py-1 text-sm"
                      name="note"
                      required
                      maxLength={2000}
                      aria-label="Review note"
                      placeholder="Describe the fix or reason to reopen"
                    />
                    {row.replayable && (
                      <label className="inline-flex items-center gap-1.5 text-xs text-muted">
                        <input
                          defaultChecked={Boolean(row.replayRequestedAt)}
                          name="replay"
                          type="checkbox"
                          className="accent-accent"
                        />
                        Replay this record on the next attempt
                      </label>
                    )}
                    <Button type="submit" size="sm" variant="secondary">
                      {row.resolvedAt ? "Reopen" : "Resolve"}
                    </Button>
                  </form>
                )}
              </li>
            ))}
          </ol>
          <nav
            aria-label="Migration exceptions"
            className="mt-3 flex gap-4 text-accent"
          >
            {notes > 0 && (
              <NextLink
                href={
                  importPath + "?run=" + selected.id + "&notes=" + (notes - 1)
                }
              >
                Previous
              </NextLink>
            )}
            {exceptions.length > 50 && (
              <NextLink
                href={
                  importPath + "?run=" + selected.id + "&notes=" + (notes + 1)
                }
              >
                Next
              </NextLink>
            )}
          </nav>
        </details>
      ) : null}

      {selected && divergences.length > 0 ? (
        <details
          className="mb-6 rounded-lg border border-separator bg-surface p-4 text-sm"
          id="reconciliation"
        >
          <summary className="cursor-pointer font-medium">
            Reconciliation decisions
          </summary>
          <p className="mt-2 text-xs text-muted">
            Each record the check found diverging, with one disposition. For a
            record changed at the source and edited here, decide which version
            stands; the next import and the next check read that decision.
          </p>
          <ul className="mt-3 space-y-2">
            {divergences.slice(0, 50).map((item) => (
              <li
                className="break-words"
                key={item.id}
              >
                <span className="text-muted">{item.disposition} · </span>
                {item.sourceId}
                {item.disposition === "moved" &&
                  item.detail &&
                  typeof item.detail === "object" &&
                  !Array.isArray(item.detail) &&
                  typeof (item.detail as Record<string, unknown>).toTeamKey ===
                    "string" &&
                  ` → ${(item.detail as Record<string, unknown>).toTeamKey}`}
                <p className="mt-1 text-xs font-medium">
                  {item.decision === "take-source"
                    ? "Source's version chosen"
                    : item.decision === "keep-local"
                      ? "Local version kept"
                      : item.decision === "source-taken"
                        ? "Source's version taken by a later import"
                        : "Undecided"}
                </p>
                {item.note ? (
                  <p className="mt-1 text-xs text-muted">{item.note}</p>
                ) : null}
                {!item.decision ||
                (item.decision !== "source-taken" &&
                  item.disposition === "conflict") ? (
                  <form
                    action={decideItem}
                    className="my-2 flex flex-wrap items-center gap-2"
                  >
                    <input type="hidden" name="runId" value={selected.id} />
                    <input
                      type="hidden"
                      name="sourceId"
                      value={item.sourceId}
                    />
                    <input
                      className="min-w-40 flex-1 rounded-md border border-separator bg-background px-2 py-1 text-sm"
                      name="note"
                      required
                      maxLength={2000}
                      aria-label="Decision note"
                      placeholder="Why this version stands"
                    />
                    <Button
                      name="decision"
                      type="submit"
                      size="sm"
                      value="take-source"
                      variant="secondary"
                    >
                      Take the source{"'"}s version
                    </Button>
                    <Button
                      name="decision"
                      type="submit"
                      size="sm"
                      value="keep-local"
                      variant="secondary"
                    >
                      Keep the local version
                    </Button>
                  </form>
                ) : null}
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      {unmatched && (unmatched.authors.length > 0 || authorPage > 0) ? (
        <details
          id="import-authors"
          open={query.authors !== undefined}
          className="mb-6 space-y-3 rounded-xl border border-separator bg-overlay p-5 shadow-sm"
        >
          <summary className="cursor-pointer text-[14px] font-semibold text-foreground">
            Unmatched authors
          </summary>
          <p className="text-[13px] text-muted">
            These people are credited on imported work in this team. Attribution
            does not create an account or grant access.
          </p>
          <ul className="divide-y divide-separator">
            {unmatched.authors.map((person) => (
              <li
                key={person.id}
                className="flex flex-wrap items-center justify-between gap-2 py-2 text-[13px]"
              >
                <div className="min-w-0 break-words">
                  <strong>{person.name || "Unknown"}</strong> {person.email}
                  <p className="text-[12px] text-muted">
                    {person.source} · {person.sourceId}
                  </p>
                </div>
                <span className="flex flex-wrap items-center gap-2 text-muted">
                  {person._count.issues} issues · {person._count.comments}{" "}
                  comments
                  {person.account ? (
                    <span className="text-success">
                      Matched to {person.account.name ?? person.account.email}
                    </span>
                  ) : person.userId ? (
                    <span className="text-muted">Matched to a removed account</span>
                  ) : (
                    <form action={matchAuthor} className="flex items-center gap-1">
                      <input name="id" type="hidden" value={person.id} />
                      <input
                        name="authors"
                        type="hidden"
                        value={authorPage}
                      />
                      <select
                        aria-label="Match to an account"
                        className="h-7 rounded-md border border-separator bg-background px-2 text-[12px] text-foreground"
                        defaultValue=""
                        name="userId"
                      >
                        <option value="">Match to an account…</option>
                        {accounts.map((seat) => (
                          <option key={seat.user.id} value={seat.user.id}>
                            {seat.user.name ?? seat.user.email}
                          </option>
                        ))}
                      </select>
                      <Button size="sm" variant="secondary">
                        Match
                      </Button>
                    </form>
                  )}
                </span>
              </li>
            ))}
          </ul>
          <nav
            aria-label="Imported authors"
            className="flex gap-4 text-[13px] text-accent"
          >
            {authorPage > 0 && (
              <NextLink href={authorLink(authorPage - 1)}>Previous</NextLink>
            )}
            {unmatched.more && (
              <NextLink href={authorLink(authorPage + 1)}>Next</NextLink>
            )}
          </nav>
        </details>
      ) : null}
      {parked && (parked.count > 0 || manifests.length > 0) ? (
        <section
          className="mb-6 space-y-2 rounded-xl border border-separator bg-overlay p-5 shadow-sm"
          id="migration-history"
        >
          <h2 className="text-[14px] font-semibold text-foreground">
            Migration history
          </h2>
          {manifests.length > 0 ? (
            <ul className="space-y-1 text-[12px]">
              {manifests.slice(0, 6).map((entry) => (
                <li key={`${entry.runId}:${entry.resourceType}:${entry.version}`}>
                  <span className="text-muted">
                    {new Date(entry.createdAt).toLocaleString()} · manifest{" "}
                    {entry.resourceType} · version {entry.version}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[12px] text-muted">
              No import of this workspace has ended with a clean check yet, so
              there is no manifest.
            </p>
          )}
          {parked.count > 0 ? (
            <div className="text-[12px]">
              <p className="text-foreground">
                {parked.count} relationship{parked.count === 1 ? "" : "s"}{" "}
                parked until the other team is imported
                {parked.oldestAt
                  ? ` (the oldest since ${new Date(parked.oldestAt).toLocaleDateString()})`
                  : ""}
                .
              </p>
              <ul className="mt-1 space-y-0.5 text-muted">
                {parked.sample.map((edge) => (
                  <li key={edge}>{edge}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </section>
      ) : null}
      {runs.length > 1 ? (
        <section className="mb-6 space-y-2 rounded-xl border border-separator bg-overlay p-5 shadow-sm">
          <h2 className="text-[14px] font-semibold text-foreground">
            Earlier imports
          </h2>
          <ul className="space-y-1 text-[12px]">
            {runs.map((run) => (
              <li key={run.id}>
                <NextLink
                  className={`rounded-md px-2 py-1 hover:bg-default ${
                    run.id === selected?.id
                      ? "bg-default font-medium text-foreground"
                      : "text-muted"
                  }`}
                  href={`${importPath}?run=${run.id}`}
                >
                  {new Date(run.createdAt).toLocaleString()} · {run.status}
                  {run.counts &&
                  typeof run.counts === "object" &&
                  "issues" in run.counts
                    ? ` · ${String(
                        (run.counts as { issues?: number }).issues ?? 0,
                      )} issues`
                    : ""}
                </NextLink>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {query.created != null ? (
        <div className="mb-6 rounded-xl border border-separator bg-surface/60 p-4 text-sm">
          <p className="font-medium">
            Imported {query.created} of {query.total} issues
          </p>
          {errorList.length ? (
            <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-danger">
              {errorList.map((err) => (
                <li key={err}>{err}</li>
              ))}
            </ul>
          ) : (
            <p className="mt-1 text-xs text-muted">No errors.</p>
          )}
        </div>
      ) : null}

      <div className="space-y-5">
        <section className="space-y-3 rounded-xl border border-separator bg-overlay p-5 shadow-sm">
          <h2 className="text-[14px] font-semibold text-foreground">
            CSV import
          </h2>
          <p className="text-[13px] text-muted">
            In Linear: Issues → Export CSV. Columns are matched by name: ID,
            Title, Description, Status, Priority, Estimate, Due Date, Assignee
            (by email), Labels, Project, Parent issue and Cycle. Parents are
            linked after every row is created.
          </p>
          <form action={importCsv} className="space-y-3">
            <input
              required
              accept=".csv,text/csv"
              className="block w-full rounded-md border border-separator bg-surface px-3 py-2 text-[13px] text-foreground file:mr-3 file:rounded file:border-0 file:bg-default file:px-2.5 file:py-1 file:text-[12px] file:font-medium"
              name="file"
              type="file"
            />
            <Button className="h-8 text-[12px]" size="sm" type="submit">
              Upload CSV
            </Button>
          </form>
        </section>

        <section className="space-y-3 rounded-xl border border-separator bg-overlay p-5 shadow-sm">
          <h2 className="text-[14px] font-semibold text-foreground">
            Linear API import
          </h2>
          <p className="text-[13px] text-muted">
            Runs in the background from a Linear personal API key and keeps
            issue numbers, workflow states, relations, threaded comments and
            links. A dry run counts what would arrive and writes nothing. The
            key is stored encrypted until the run ends, then deleted.
          </p>
          <ImportApiForm
            action={startLinearImport}
            canStart={isAdmin}
            hasCheckpoint={Boolean(checkpoints[0])}
          />
        </section>

        <section className="space-y-3 rounded-xl border border-separator bg-overlay p-5 shadow-sm">
          <h2 className="text-[14px] font-semibold text-foreground">
            Export in Linear&rsquo;s shape
          </h2>
          {role !== "GUEST" ? (
            <LinearExportPanel
              key={teamId}
              teamId={teamId}
              teamSlug={teamSlug}
              background={objectStorageKind() === "s3"}
            />
          ) : (
            <p className="text-muted">Only team members can export issues.</p>
          )}
        </section>
      </div>
    </SettingsPage>
  );
}
