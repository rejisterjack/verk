import { roleAtLeast } from "@/lib/roles";
import { discussionScope } from "@/lib/services/guest-scope";
import NextLink from "next/link";
import { notFound, redirect } from "next/navigation";
import { ChevronRightIcon } from "@heroicons/react/24/outline";

import {
  CreateCustomerForm,
  CustomerValueForm,
  LinkCustomerRequestForm,
} from "@/components/customers-forms";
import { EmptyState } from "@/components/empty-state";
import { ViewToolbar } from "@/components/page-header";
import { SubmitButton as Button } from "@/components/submit-button";
import { prisma } from "@/lib/db";
import { formatArr } from "@/lib/demand";
import { requireTeamBySlug } from "@/lib/rbac";
import {
  addCustomerRequest,
  createCustomer,
  deleteCustomer,
  deleteCustomerRequest,
  listCustomers,
  updateCustomerValue,
} from "@/lib/services/surface";
import { issueKeyFor } from "@/lib/team-key";

export default async function CustomersPage({
  params,
  searchParams,
}: {
  searchParams: Promise<{ archived?: string }>;
  params: Promise<{ teamSlug: string }>;
}) {
  const { teamSlug } = await params;
  let teamCtx;

  try {
    teamCtx = await requireTeamBySlug(teamSlug, "MEMBER");
  } catch {
    notFound();
  }
  const teamId = teamCtx.team.id;
  const actor = { userId: teamCtx.user.id, role: teamCtx.membership.role };
  async function current() {
    const session = await requireTeamBySlug(teamSlug, "MEMBER");
    if (session.team.id !== teamId) notFound();
    return { userId: session.user.id, role: session.membership.role };
  }
  const archived = (await searchParams).archived === "1";
  const [allCustomers, issues] = await Promise.all([
    listCustomers(teamId, actor, archived),
    prisma.issue.findMany({
      where: {
        ...(await discussionScope(teamId, actor.userId, actor.role)),
        teamId,
        archivedAt: null,
      },
      select: { id: true, number: true, title: true },
      orderBy: { number: "desc" },
      take: 200,
    }),
  ]);
  const customers = allCustomers.filter((c) => !!c.archivedAt === archived);
  const issueById = new Map(issues.map((issue) => [issue.id, issue]));
  const totalArr = customers.reduce((sum, c) => sum + (c.arr || 0), 0);
  const totalRequests = customers.reduce(
    (sum, c) => sum + c._count.requests,
    0,
  );

  async function create(formData: FormData) {
    "use server";
    await current();
    await createCustomer(teamId, {
      name: String(formData.get("name") ?? ""),
      domain: String(formData.get("domain") ?? ""),
      tier: String(formData.get("tier") ?? ""),
      arr: String(formData.get("arr") ?? "").trim() || undefined,
    });
    redirect(`/t/${teamSlug}/customers`);
  }

  return (
    <div className="flex flex-col">
      <ViewToolbar
        actions={
          <div className="flex items-center gap-3">
            <NextLink
              className="text-xs text-muted hover:underline"
              href={
                "/t/" +
                teamSlug +
                "/customers" +
                (archived ? "" : "?archived=1")
              }
            >
              {archived ? "Active accounts" : "Archived accounts"}
            </NextLink>
            <NextLink
              className="inline-flex h-7 items-center rounded-md border border-separator bg-surface px-2.5 text-[12px] font-medium text-foreground transition-colors hover:bg-default"
              href={`/t/${teamSlug}/customers/demand`}
            >
              Demand by issue →
            </NextLink>
          </div>
        }
        description="Track customer accounts, ARR, and feature requests linked to issues."
        title={archived ? "Archived customers" : "Customers"}
        titleAdornment={
          customers.length > 0 ? (
            <span className="rounded-full border border-separator bg-surface px-2 py-0.5 text-[11px] font-medium tabular-nums text-muted">
              {customers.length}
            </span>
          ) : null
        }
      />

      <div className="mx-auto w-full max-w-6xl space-y-6 px-4 py-6 md:px-6">
        {/* KPI summary */}
        <section className="grid gap-3 sm:grid-cols-3">
          <div className="rounded-xl border border-separator bg-overlay px-4 py-3 shadow-sm">
            <p className="text-[11px] font-medium uppercase tracking-wider text-muted">
              Customers
            </p>
            <p className="mt-1 text-2xl font-semibold tabular-nums text-foreground">
              {customers.length}
            </p>
          </div>
          <div className="rounded-xl border border-separator bg-overlay px-4 py-3 shadow-sm">
            <p className="text-[11px] font-medium uppercase tracking-wider text-muted">
              Total ARR
            </p>
            <p className="mt-1 text-2xl font-semibold tabular-nums text-foreground">
              {totalArr > 0 ? formatArr(totalArr) : "—"}
            </p>
          </div>
          <div className="rounded-xl border border-separator bg-overlay px-4 py-3 shadow-sm">
            <p className="text-[11px] font-medium uppercase tracking-wider text-muted">
              Logged requests
            </p>
            <p className="mt-1 text-2xl font-semibold tabular-nums text-foreground">
              {totalRequests}
            </p>
          </div>
        </section>

        {/* Add customer */}
        <section className="rounded-xl border border-separator bg-overlay p-4 shadow-sm">
          <div className="mb-3">
            <h2 className="text-[13px] font-semibold text-foreground">
              Add customer
            </h2>
            <p className="text-[11px] text-muted">
              Record an organization to attach feature requests and weight issue
              demand by ARR.
            </p>
          </div>
          <CreateCustomerForm action={create} />
        </section>

        {/* Customers list */}
        {customers.length === 0 ? (
          <EmptyState
            description="Add a customer above to track tier, ARR, and link incoming requests to issues."
            title="No customers yet"
          />
        ) : (
          <ul className="space-y-4">
            {customers.map((customer) => (
              <li
                key={customer.id}
                className="space-y-4 rounded-xl border border-separator bg-overlay p-5 shadow-sm"
              >
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-separator pb-3">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-[16px] font-semibold text-foreground">
                        <NextLink
                          className="hover:underline"
                          href={`/t/${teamSlug}/customers/${customer.id}`}
                        >
                          {customer.name}
                        </NextLink>
                      </h2>
                      {customer.domain ? (
                        <span className="rounded-full border border-separator bg-surface px-2 py-0.5 text-[11px] text-muted">
                          {customer.domain}
                        </span>
                      ) : null}
                      {customer.tier ? (
                        <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-medium text-accent-soft-foreground">
                          {customer.tier}
                        </span>
                      ) : null}
                      {customer.arr ? (
                        <span className="rounded-full border border-separator bg-surface px-2 py-0.5 text-[11px] font-medium tabular-nums text-foreground">
                          {formatArr(customer.arr)} / yr
                        </span>
                      ) : null}
                      <span className="rounded-full border border-separator bg-surface px-2 py-0.5 text-[11px] tabular-nums text-muted">
                        {customer._count.requests}{" "}
                        {customer._count.requests === 1
                          ? "request"
                          : "requests"}
                      </span>
                    </div>
                  </div>

                  {roleAtLeast(teamCtx.membership.role, "ADMIN") && (
                    <form
                      action={async () => {
                        "use server";
                        const session = await requireTeamBySlug(
                          teamSlug,
                          "ADMIN",
                        );
                        if (session.team.id !== teamId) notFound();
                        await deleteCustomer(teamId, customer.id);
                        redirect(`/t/${teamSlug}/customers`);
                      }}
                    >
                      <Button
                        className="h-7 px-2.5 text-[12px] text-danger-soft-foreground hover:bg-danger-soft"
                        size="sm"
                        type="submit"
                        variant="ghost"
                      >
                        Delete customer
                      </Button>
                    </form>
                  )}
                </div>

                <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
                  {/* Feature requests */}
                  <div className="space-y-3 rounded-lg border border-separator bg-surface/50 p-3.5">
                    <div className="flex items-center justify-between">
                      <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                        Requests
                      </h3>
                      <span className="text-[11px] tabular-nums text-muted">
                        {customer.requests.length}
                      </span>
                    </div>

                    {customer.requests.length === 0 ? (
                      <p className="text-[12px] text-muted">
                        No requests logged yet.
                      </p>
                    ) : (
                      <ul className="divide-y divide-separator rounded-md border border-separator bg-background text-[12px]">
                        {customer.requests.map((request) => {
                          const linked = request.issueId
                            ? issueById.get(request.issueId)
                            : undefined;

                          return (
                            <li
                              key={request.id}
                              className="flex items-center justify-between gap-2 px-3 py-2"
                            >
                              <div className="flex min-w-0 flex-1 items-center gap-2">
                                {linked ? (
                                  <NextLink
                                    className="shrink-0 rounded bg-accent-soft px-1.5 py-0.5 font-mono text-[11px] font-medium text-accent-soft-foreground hover:underline"
                                    href={`/t/${teamSlug}/issues/${linked.number}`}
                                  >
                                    {issueKeyFor(teamCtx.team, linked.number)}
                                  </NextLink>
                                ) : null}
                                <span
                                  className="truncate text-foreground"
                                  title={request.body}
                                >
                                  {request.body}
                                </span>
                              </div>
                              <form
                                action={async () => {
                                  "use server";
                                  await deleteCustomerRequest(
                                    teamId,
                                    request.id,
                                    await current(),
                                  );
                                  redirect(`/t/${teamSlug}/customers`);
                                }}
                              >
                                <Button
                                  className="h-6 px-2 text-[11px] text-danger-soft-foreground hover:bg-danger-soft"
                                  size="sm"
                                  type="submit"
                                  variant="ghost"
                                >
                                  Remove
                                </Button>
                              </form>
                            </li>
                          );
                        })}
                      </ul>
                    )}

                    <div className="border-t border-separator/70 pt-2.5">
                      <LinkCustomerRequestForm
                        action={async (formData) => {
                          "use server";
                          const issueNumber = Number(
                            formData.get("issueNumber"),
                          );

                          await addCustomerRequest(
                            teamId,
                            customer.id,
                            {
                              body: String(formData.get("body") ?? ""),
                              ...(Number.isFinite(issueNumber) &&
                              issueNumber > 0
                                ? { issueNumber }
                                : {}),
                            },
                            await current(),
                          );
                          redirect(`/t/${teamSlug}/customers`);
                        }}
                        issues={issues}
                      />
                    </div>
                  </div>

                  {/* Account tier & ARR */}
                  <div className="space-y-3 rounded-lg border border-separator bg-surface/50 p-3.5">
                    <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                      Account value
                    </h3>
                    <CustomerValueForm
                      action={async (formData) => {
                        "use server";
                        await updateCustomerValue(
                          teamId,
                          customer.id,
                          {
                            tier: String(formData.get("tier") ?? ""),
                            arr: String(formData.get("arr") ?? "").trim() || 0,
                          },
                          (await current()).role,
                        );
                        redirect(`/t/${teamSlug}/customers`);
                      }}
                      arr={customer.arr}
                      tier={customer.tier}
                    />
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}

        {/* Collapsible API intake reference */}
        <details className="group rounded-xl border border-separator bg-surface/50 p-4 text-[12px] text-muted">
          <summary className="flex cursor-pointer select-none list-none items-center gap-1.5 font-medium text-foreground [&::-webkit-details-marker]:hidden">
            <ChevronRightIcon className="size-3 shrink-0 text-muted transition-transform group-open:rotate-90" />
            Intake API endpoint &amp; payload example
          </summary>
          <div className="mt-3 space-y-2 border-t border-separator pt-3">
            <p className="font-mono text-foreground">
              POST /api/teams/{teamId}/intake
            </p>
            <p className="font-mono">Authorization: Bearer $INTAKE_TOKEN</p>
            <pre className="overflow-x-auto rounded-lg border border-separator bg-background p-3 font-mono text-[11px] text-foreground">
              {`{
  "title": "Request title",
  "customer": "Customer name",
  "detail": "What they asked for"
}`}
            </pre>
          </div>
        </details>
      </div>
    </div>
  );
}
