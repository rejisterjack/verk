import Link from "next/link";
import { notFound } from "next/navigation";
import { revalidatePath } from "next/cache";
import { CustomerProgressLink } from "@/components/customer-progress-link";
import { prisma } from "@/lib/db";
import { requireTeamBySlug } from "@/lib/rbac";
import { roleAtLeast } from "@/lib/roles";
import { issueKeyFor } from "@/lib/team-key";
import {
  saveCustomerAccount,
  addCustomerRequest,
  changeRequest,
  editProgress,
  customerAccount,
  saveContact,
  deleteContact,
  REQUEST_STATUSES,
} from "@/lib/services/customer-requests";
const field =
  "block w-full rounded-md border border-separator bg-background px-2 py-1.5 text-sm text-foreground";
const submit =
  "rounded-md bg-accent px-3 py-1.5 text-sm font-medium text-accent-foreground disabled:opacity-50";
const card = "space-y-3 rounded-lg border border-separator bg-surface p-4";
function value(data: FormData, key: string) {
  return String(data.get(key) ?? "").trim();
}
function fields(data: FormData) {
  const issue = value(data, "issueNumber");
  return {
    priority: value(data, "priority"),
    contactId: value(data, "contactId") || null,
    projectId: value(data, "projectId") || null,
    ...(issue ? { issueNumber: Number(issue) } : { issueId: null }),
  };
}
export default async function AccountPage({
  params,
}: {
  params: Promise<{ teamSlug: string; customerId: string }>;
}) {
  const { teamSlug, customerId } = await params;
  const session = await requireTeamBySlug(teamSlug, "MEMBER");
  const teamId = session.team.id;
  const path = "/t/" + teamSlug + "/customers";
  async function current() {
    const member = await requireTeamBySlug(teamSlug, "MEMBER");
    if (member.team.id !== teamId) notFound();
    return { userId: member.user.id, role: member.membership.role };
  }
  const actor = { userId: session.user.id, role: session.membership.role };
  const [account, owners, projects] = await Promise.all([
    customerAccount(teamId, customerId, actor).catch((error) => {
      if (error.status === 404) notFound();
      throw error;
    }),
    prisma.membership.findMany({
      where: { teamId, role: { not: "GUEST" }, user: { disabled: false } },
      select: { user: { select: { id: true, name: true, email: true } } },
    }),
    prisma.project.findMany({
      where: {
        OR: [{ teamId }, { contributors: { some: { teamId } } }],
        archivedAt: null,
      },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
  ]);
  const admin = roleAtLeast(actor.role, "ADMIN");

  async function profile(data: FormData) {
    "use server";
    const list = (key: string) =>
      value(data, key)
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean);
    await saveCustomerAccount(
      teamId,
      customerId,
      await current(),
      data.has("archived")
        ? { archived: data.get("archived") === "yes" }
        : {
            name: value(data, "name"),
            ownerId: value(data, "ownerId") || null,
            status: value(data, "status"),
            tier:value(data,"tier"),
            arr:Number(data.get("arr")),
            size: value(data, "size") ? Number(data.get("size")) : null,
            domains: list("domains"),
            externalIds: list("externalIds"),
          },
    );
    revalidatePath(path);
    revalidatePath(path + "/demand");
    revalidatePath(path + "/" + customerId);
  }
  async function contact(data: FormData) {
    "use server";
    await saveContact(teamId, customerId, await current(), {
      id: value(data, "id") || undefined,
      name: value(data, "name"),
      email: value(data, "email"),
      title: value(data, "title") || null,
    });
    revalidatePath(path);
    revalidatePath(path + "/demand");
    revalidatePath(path + "/" + customerId);
  }
  async function remove(data: FormData) {
    "use server";
    await deleteContact(teamId, customerId, value(data, "id"), await current());
    revalidatePath(path);
    revalidatePath(path + "/demand");
    revalidatePath(path + "/" + customerId);
  }
  async function create(data: FormData) {
    "use server";
    await addCustomerRequest(
      teamId,
      customerId,
      { body: value(data, "body"), ...fields(data) },
      await current(),
    );
    revalidatePath(path);
    revalidatePath(path + "/demand");
    revalidatePath(path + "/" + customerId);
  }
  async function archive(data: FormData) {
    "use server";
    await changeRequest(
      teamId,
      customerId,
      value(data, "requestId"),
      await current(),
      {
        revision: Number(data.get("revision")),
        archived: data.get("archive") === "yes",
      },
    );
    revalidatePath(path);
    revalidatePath(path + "/demand");
    revalidatePath(path + "/" + customerId);
  }
  async function progress(data:FormData){
    "use server";
    const revision=Number(data.get("revision"));
    await editProgress(teamId,customerId,value(data,"requestId"),value(data,"updateId"),await current(),
      data.get("action")==="withdraw" ? {action:"withdraw",revision} : {
        action:"correct",revision,message:value(data,"message"),status:value(data,"status"),
      });
    revalidatePath(path+"/"+customerId);
  }
  async function update(data: FormData) {
    "use server";
    await changeRequest(
      teamId,
      customerId,
      value(data, "requestId"),
      await current(),
      {
        ...fields(data),
        status: value(data, "status"),
        revision: Number(data.get("revision")),
        message: value(data, "message") || undefined,
        publish: data.has("publish"),
      },
    );
    revalidatePath(path);
    revalidatePath(path + "/demand");
    revalidatePath(path + "/" + customerId);
  }
  function contactForm(c?: (typeof account.contacts)[number]) {
    return (
      <form action={contact} className="space-y-2">
        {c && <input type="hidden" name="id" value={c.id} />}
        <label className="block">
          Name
          <input
            className={field}
            required
            maxLength={120}
            name="name"
            defaultValue={c?.name}
          />
        </label>
        <label className="block">
          Email
          <input
            className={field}
            required
            type="email"
            name="email"
            defaultValue={c?.email}
          />
        </label>
        <label className="block">
          Job title
          <input
            className={field}
            maxLength={120}
            name="title"
            defaultValue={c?.title ?? ""}
          />
        </label>
        <div className="flex items-center justify-between">
          <button className={submit}>
            {c ? "Save contact" : "Add contact"}
          </button>
          {c && (
            <button className="text-danger" formAction={remove} formNoValidate>
              Remove
            </button>
          )}
        </div>
      </form>
    );
  }
  function options(row?: (typeof account.requests)[number]) {
    return (
      <div className="grid gap-3 sm:grid-cols-2">
        <label>
          Requested by
          <select
            className={field}
            name="contactId"
            defaultValue={row?.contactId ?? ""}
          >
            <option value="">No contact</option>
            {account.contacts.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} · {c.email}
              </option>
            ))}
          </select>
        </label>
        <label>
          Priority
          <select
            className={field}
            name="priority"
            defaultValue={row?.priority ?? "NONE"}
          >
            {["NONE", "LOW", "MEDIUM", "HIGH", "URGENT"].map((p) => (
              <option key={p} value={p}>
                {p[0] + p.slice(1).toLowerCase()}
              </option>
            ))}
          </select>
        </label>
        <label>
          Issue number
          <input
            className={field}
            type="number"
            name="issueNumber"
            min={1}
            defaultValue={row?.issue?.number}
          />
        </label>
        <label>
          Project
          <select
            name="projectId"
            className={field}
            defaultValue={row?.projectId ?? ""}
          >
            <option value="">No project</option>
            {row?.project && !projects.some((p) => p.id === row.projectId) && (
              <option value={row.projectId ?? ""}>
                {row.project.name} (archived)
              </option>
            )}
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      </div>
    );
  }
  return (
    <main className="mx-auto w-full max-w-6xl space-y-5 p-5 text-sm text-foreground">
      <Link href={path} className="text-muted hover:underline">
        ← Customers
      </Link>
      <h1 className="text-xl font-semibold">{account.name}</h1>
      <details className={card}>
        <summary className="cursor-pointer">
          {account.archivedAt ? "Archived account" : "Account details"}
        </summary>
        <form action={profile} className="grid items-end gap-3 sm:grid-cols-2">
          <label>
            Name
            <input
              className={field}
              name="name"
              required
              maxLength={120}
              defaultValue={account.name}
            />
          </label>
          <label>
            Account owner
            <select
              className={field}
              name="ownerId"
              defaultValue={account.ownerId ?? ""}
            >
              <option value="">Unassigned</option>
              {owners.map(({ user }) => (
                <option key={user.id} value={user.id}>
                  {user.name || user.email}
                </option>
              ))}
            </select>
          </label>
          <label>
            Domains, separated by commas
            <input
              className={field}
              name="domains"
              defaultValue={account.domains.join(", ") || account.domain}
            />
          </label>
          <label>
            External IDs, separated by commas
            <input
              className={field}
              name="externalIds"
              defaultValue={account.externalIds.join(", ")}
            />
          </label>
          <label>
            Employees
            <input
              type="number"
              min={0}
              max={2147483647}
              name="size"
              defaultValue={account.size ?? ""}
              className={field}
            />
          </label>
          <label>
            Status
            <select
              className={field}
              name="status"
              defaultValue={account.status}
            >
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
          </label>
          <label>Tier<input name="tier" className={field} maxLength={60} defaultValue={account.tier}/></label>
          <label>Annual recurring revenue<input name="arr" required type="number" min={0} max={2147483647} step={1} className={field} defaultValue={account.arr}/></label>
          <button className={submit}>Save account</button>
          {admin && (
            <button
              formNoValidate
              name="archived"
              value={account.archivedAt ? "no" : "yes"}
              className="text-muted hover:underline"
            >
              {account.archivedAt
                ? "Restore account"
                : "Archive account and revoke shared links"}
            </button>
          )}
        </form>
      </details>
      <div className="grid items-start gap-5 lg:grid-cols-[18rem_minmax(0,1fr)]">
        <aside className={card}>
          <h2 className="font-semibold">Contacts</h2>
          {account.contacts.map((c) => (
            <details
              key={c.id}
              className="break-words border-t border-separator pt-2"
            >
              <summary className="cursor-pointer">
                {c.name}{" "}
                <span className="block text-xs text-muted">{c.email}</span>
              </summary>
              {contactForm(c)}
            </details>
          ))}
          <details open={!account.contacts.length}>
            <summary className="cursor-pointer text-accent">
              New contact
            </summary>
            {contactForm()}
          </details>
        </aside>
        <section className="min-w-0 space-y-4">
          <h2 className="font-semibold">
            Requests ({account.requests.length})
          </h2>
          {!account.archivedAt && (
            <details className={card} open={!account.requests.length}>
              <summary className="cursor-pointer font-medium">
                New request
              </summary>
              <form action={create} className="space-y-3">
                <label>
                  What did the customer ask for?
                  <textarea
                    required
                    name="body"
                    maxLength={5000}
                    className={field}
                  />
                </label>
                {options()}
                <button className={submit}>Add request</button>
              </form>
            </details>
          )}
          {account.requests.map((r) => (
            <article id={r.id} key={r.id} className={card}>
              <p className="whitespace-pre-wrap break-words font-medium">
                {r.body}
              </p>
              {r.issue && (
                <Link
                  className="block text-accent hover:underline"
                  href={"/t/" + teamSlug + "/issues/" + r.issue.number}
                >
                  {issueKeyFor(session.team, r.issue.number)} · {r.issue.title}
                </Link>
              )}
              <form action={archive}>
                <input type="hidden" name="requestId" value={r.id} />
                <input type="hidden" name="revision" value={r.revision} />
                <button
                  name="archive"
                  value={r.archivedAt ? "no" : "yes"}
                  className="text-muted hover:underline"
                >
                  {r.archivedAt
                    ? "Archived · Restore request"
                    : "Archive request and revoke its link"}
                </button>
              </form>
              {!r.archivedAt && (
                <form action={update} key={r.revision} className="space-y-3">
                  <input type="hidden" name="revision" value={r.revision} />
                  <input type="hidden" name="requestId" value={r.id} />
                  {options(r)}
                  <label className="block">
                    Status
                    <select
                      name="status"
                      className={field}
                      defaultValue={r.status}
                    >
                      {REQUEST_STATUSES.map((s) => (
                        <option key={s} value={s}>
                          {s.toLowerCase().replaceAll("_", " ")}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block">
                    Update
                    <textarea
                      name="message"
                      className={field}
                      maxLength={5000}
                      placeholder="Internal by default"
                    />
                  </label>
                  <label className="flex items-center gap-2">
                    <input type="checkbox" name="publish" />
                    Publish this message and status to anyone with the progress
                    link
                  </label>
                  {r.shareExpiresAt && <p className="text-xs text-muted">Changing the linked issue or project revokes the progress link.</p>}
                  <button className={submit}>Save changes</button>
                </form>
              )}
              {admin && !r.archivedAt && !account.archivedAt && (
                <CustomerProgressLink
                  endpoint={
                    "/api/teams/" +
                    teamId +
                    "/customers/" +
                    customerId +
                    "/requests/" +
                    r.id +
                    "/share"
                  }
                  initialExpiry={r.shareExpiresAt?.toISOString() ?? null}
                />
              )}
              {r.updates.map((u) => (
                <div key={u.id} className="border-t border-separator pt-3">
                  <p className="text-xs text-muted">
                    {u.author?.name || u.author?.email || "Former member"} ·{" "}
                    {u.createdAt.toLocaleDateString()} ·{" "}
                    {u.withdrawnAt ? "Withdrawn" : u.published ? (u.replacesId?"Published correction":"Published") : "Internal"} ·{" "}
                    {u.status.toLowerCase().replaceAll("_", " ")}
                  </p>
                  <p className="whitespace-pre-wrap break-words">{u.body}</p>
                  {u.published && (admin || actor.userId===u.authorId) && (
                    <details className="mt-2">
                      <summary className="cursor-pointer text-xs text-muted">Correct or withdraw update</summary>
                      <form action={progress} className="mt-2 space-y-2">
                        <input type="hidden" name="requestId" value={r.id}/>
                        <input type="hidden" name="updateId" value={u.id}/>
                        <input type="hidden" name="revision" value={r.revision}/>
                        <p className="text-xs text-muted">The original will stay in the internal history and disappear from the customer link.</p>
                        {!r.archivedAt && !account.archivedAt && <>
                          <label className="block">Published status<select className={field} name="status" defaultValue={u.status}>
                            {REQUEST_STATUSES.map(s=><option key={s} value={s}>{s.toLowerCase().replaceAll("_"," ")}</option>)}
                          </select></label>
                          <label className="block">Corrected message<textarea className={field} name="message" defaultValue={u.body} required maxLength={5000}/></label>
                          <button className={submit} name="action" value="correct">Publish correction</button>
                        </>}
                        <button className="px-2 py-1 text-danger hover:underline" name="action" value="withdraw" formNoValidate>Withdraw update</button>
                      </form>
                    </details>
                  )}
                </div>
              ))}
            </article>
          ))}
        </section>
      </div>
    </main>
  );
}
