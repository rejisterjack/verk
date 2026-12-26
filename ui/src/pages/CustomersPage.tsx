import { CreateDialog } from "../components/Dialog";
import { useReportError } from "../components/Toast";
import { LoadError } from "../components/UI";
import { type FormEvent, useState } from "react";
import { useOutletContext } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, type Team } from "../lib/api";
import { IconCustomers, IconLink, IconX } from "../components/Icons";
import { useToast } from "../components/Toast";
import {
  Avatar,
  Badge,
  Button,
  CopyButton,
  EmptyState,
  PageHeader,
  SkeletonRows,
} from "../components/UI";

interface Customer {
  id: string;
  name: string;
  domain: string;
  tier: string;
  arr: number;
  status: string;
}

export function CustomersPage() {
  const { team } = useOutletContext<{ team: Team }>();
  const qc = useQueryClient();
  const { toast } = useToast();
  const reportError = useReportError();
  const [name, setName] = useState("");
  const [domain, setDomain] = useState("");
  const [tier, setTier] = useState("Enterprise");
  const [arr, setArr] = useState("50000");
  const [selected, setSelected] = useState<Customer | null>(null);
  const [reqBody, setReqBody] = useState("");
  const [shareToken, setShareToken] = useState<string | null>(null);

  const customersQuery = useQuery({
    queryKey: ["customers", team.id],
    queryFn: () => apiFetch<{ customers: Customer[] }>(`/api/teams/${team.id}/customers`),
  });

  const createMut = useMutation({
    mutationFn: () =>
      apiFetch(`/api/teams/${team.id}/customers`, {
        method: "POST",
        body: JSON.stringify({
          name: name.trim(),
          domain: domain.trim(),
          tier: tier.trim(),
          arr: Number.parseInt(arr, 10) || 0,
        }),
      }),
    onSuccess: () => {
      setName("");
      setDomain("");
      void qc.invalidateQueries({ queryKey: ["customers", team.id] });
      toast({ title: "Customer added", tone: "success" });
    },
  });

  const createReqAndShare = async (e: FormEvent) => {
    e.preventDefault();
    if (!selected || !reqBody.trim()) return;
    const req = await apiFetch<{ id: string }>(
      `/api/teams/${team.id}/customers/${selected.id}/requests`,
      {
        method: "POST",
        body: JSON.stringify({ body: reqBody }),
      },
    );
    const share = await apiFetch<{ token: string }>(
      `/api/teams/${team.id}/customers/requests/${req.id}/share`,
      { method: "POST", body: JSON.stringify({ expiresInDays: 30 }) },
    );
    setReqBody("");
    setShareToken(share.token);
    toast({ title: "Customer request logged", tone: "success" });
  };

  const customers = customersQuery.data?.customers ?? [];
  const totalArr = customers.reduce((sum, c) => sum + (c.arr || 0), 0);
  const enterpriseCount = customers.filter((c) => c.tier?.toLowerCase() === "enterprise").length;

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        actions={
          <CreateDialog
            title="New customer"
            submit="Add customer"
            pending={createMut.isPending}
            onCreate={() => createMut.mutateAsync()}
          >
            <label>
              Customer name
              <input
                data-initial-focus
                aria-label="Customer name"
                onChange={(e) => setName(e.target.value)}
                placeholder="Customer name…"
                required
                value={name}
              />
            </label>
            <label>
              Domain
              <input
                aria-label="Customer domain"
                onChange={(e) => setDomain(e.target.value)}
                placeholder="acme.com"
                value={domain}
              />
            </label>
            <label>
              Tier
              <input
                aria-label="Customer tier"
                onChange={(e) => setTier(e.target.value)}
                placeholder="Tier"
                value={tier}
              />
            </label>
            <label>
              Annual recurring revenue ($)
              <input
                aria-label="Annual recurring revenue ($)"
                onChange={(e) => setArr(e.target.value)}
                placeholder="ARR"
                type="number"
                value={arr}
              />
            </label>
          </CreateDialog>
        }
        count={customers.length}
        icon={<IconCustomers size={15} />}
        title="Customers"
      />

      <div className="detail-split flex min-h-0 flex-1 overflow-hidden">
        <div className="verk-scroll-thin flex-1 space-y-4 overflow-auto p-5">
          {/* KPI Strip */}
          <div className="metrics grid grid-cols-2 gap-3 sm:grid-cols-3">
            <div className="rounded-lg border border-separator bg-background p-4">
              <div className="text-[12px] font-medium text-muted">Total Customers</div>
              <div className="mt-1 tabular-nums text-[24px] font-semibold tracking-tight text-foreground">
                {customers.length}
              </div>
            </div>
            <div className="rounded-lg border border-separator bg-background p-4">
              <div className="text-[12px] font-medium text-muted">Tracked ARR</div>
              <div className="mt-1 tabular-nums text-[24px] font-semibold tracking-tight text-success">
                ${totalArr.toLocaleString()}
              </div>
            </div>
            <div className="rounded-lg border border-separator bg-background p-4">
              <div className="text-[12px] font-medium text-muted">Enterprise Tier</div>
              <div className="mt-1 tabular-nums text-[24px] font-semibold tracking-tight text-foreground">
                {enterpriseCount}
              </div>
            </div>
          </div>

          {/* Customer Table */}
          {customersQuery.isError ? (
            <LoadError query={customersQuery} />
          ) : customersQuery.isLoading ? (
            <SkeletonRows count={4} />
          ) : customers.length === 0 ? (
            <EmptyState
              description="Add a customer to capture requests and share progress."
              icon={<IconCustomers size={18} />}
              title="No customers yet"
            />
          ) : (
            <div className="overflow-x-auto border-y border-separator">
              <table className="w-full text-left text-[12px]">
                <thead className="border-b border-separator bg-surface/70 text-[12px] font-medium text-muted">
                  <tr>
                    <th className="px-4 py-2.5">Customer</th>
                    <th className="px-4 py-2.5">Domain</th>
                    <th className="px-4 py-2.5">Tier</th>
                    <th className="px-4 py-2.5 text-right">ARR</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-separator/70">
                  {customers.map((c) => {
                    const active = selected?.id === c.id;
                    return (
                      <tr
                        key={c.id}
                        className={`cursor-pointer transition-colors ${
                          active ? "bg-accent-soft/50" : "hover:bg-default/45"
                        }`}
                        onClick={() => {
                          setSelected(c);
                          setShareToken(null);
                        }}
                      >
                        <td className="px-4 py-2.5">
                          <div className="flex items-center gap-2.5">
                            <Avatar name={c.name} size="sm" />
                            <button
                              type="button"
                              className="font-medium text-foreground hover:text-accent"
                            >
                              {c.name}
                            </button>
                          </div>
                        </td>
                        <td className="px-4 py-2.5 font-mono text-muted">{c.domain || "—"}</td>
                        <td className="px-4 py-2.5">
                          {c.tier ? (
                            <Badge
                              tone={c.tier.toLowerCase() === "enterprise" ? "accent" : "neutral"}
                            >
                              {c.tier}
                            </Badge>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono font-medium text-foreground">
                          ${c.arr.toLocaleString()}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Customer Inspector */}
        {selected && (
          <aside className="animate-verk-slide-in flex overflow-y-auto w-full max-w-[380px] shrink-0 flex-col border-l border-separator bg-surface p-4 shadow-dialog sm:w-96">
            <div className="flex items-start justify-between gap-2 border-b border-separator pb-3">
              <div className="flex items-center gap-2.5">
                <Avatar name={selected.name} size="lg" />
                <div>
                  <h2 className="text-[14px] font-semibold text-foreground">{selected.name}</h2>
                  <p className="font-mono text-[11px] text-muted">
                    {selected.domain || "No domain"} · ${selected.arr.toLocaleString()} ARR
                  </p>
                </div>
              </div>
              <button
                aria-label="Close customer details"
                className="rounded-md p-1 text-muted hover:bg-default hover:text-foreground"
                onClick={() => setSelected(null)}
                type="button"
              >
                <IconX size={14} />
              </button>
            </div>

            <form
              className="mt-4 space-y-2.5"
              onSubmit={(e) => void createReqAndShare(e).catch(reportError)}
            >
              <label
                className="block text-[11px] font-semibold uppercase tracking-wider text-muted"
                htmlFor="cust-req"
              >
                Customer request
              </label>
              <textarea
                id="cust-req"
                className="h-28 w-full resize-none rounded-lg border border-separator bg-field-background p-3 text-[12px] placeholder:text-muted focus:border-accent focus:outline-none"
                onChange={(e) => setReqBody(e.target.value)}
                placeholder="Describe the customer's request…"
                required
                value={reqBody}
              />
              <Button className="w-full" size="md" type="submit" variant="primary">
                <IconLink size={13} />
                Save and share request
              </Button>
            </form>

            {shareToken && (
              <div className="mt-4 rounded-xl border border-accent/25 bg-accent-soft p-3 text-[12px] text-accent-soft-foreground">
                <div className="font-medium">Progress access expires in 30 days</div>
                <div className="mt-1.5 flex items-center justify-between gap-2 rounded-md border border-accent/20 bg-overlay px-2.5 py-1.5 font-mono text-[11px] text-foreground">
                  <CopyButton label="Copy access code" value={shareToken} />
                </div>
              </div>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}
