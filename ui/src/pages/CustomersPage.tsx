import { type FormEvent, useState } from "react";
import { useOutletContext } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, type Team } from "../lib/api";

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
  const [name, setName] = useState("");
  const [domain, setDomain] = useState("");
  const [tier, setTier] = useState("Enterprise");
  const [arr, setArr] = useState("50000");
  const [selected, setSelected] = useState<Customer | null>(null);
  const [reqBody, setReqBody] = useState("");
  const [shareMsg, setShareMsg] = useState<string | null>(null);

  const customersQuery = useQuery({
    queryKey: ["customers", team.id],
    queryFn: () =>
      apiFetch<{ customers: Customer[] }>(`/api/teams/${team.id}/customers`),
  });

  const createMut = useMutation({
    mutationFn: () =>
      apiFetch(`/api/teams/${team.id}/customers`, {
        method: "POST",
        body: JSON.stringify({
          name,
          domain,
          tier,
          arr: Number.parseInt(arr, 10) || 0,
        }),
      }),
    onSuccess: () => {
      setName("");
      setDomain("");
      void qc.invalidateQueries({ queryKey: ["customers", team.id] });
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
    setShareMsg(`Request recorded · Share progress token: ${share.token}`);
  };

  const customers = customersQuery.data?.customers ?? [];

  return (
    <div className="flex h-full">
      <div className="flex-1 overflow-auto p-6">
        <h1 className="text-base font-semibold">Customers & Demand</h1>
        <p className="mt-0.5 text-xs text-muted">
          Track customer ARR, tiers, feature requests, and revocable progress links.
        </p>

        <form
          className="mt-4 flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) createMut.mutate();
          }}
        >
          <input
            className="w-48 rounded-md border border-separator bg-overlay px-3 py-1.5 text-xs"
            onChange={(e) => setName(e.target.value)}
            placeholder="Customer name…"
            required
            value={name}
          />
          <input
            className="w-40 rounded-md border border-separator bg-overlay px-3 py-1.5 font-mono text-xs"
            onChange={(e) => setDomain(e.target.value)}
            placeholder="acme.com"
            value={domain}
          />
          <input
            className="w-28 rounded-md border border-separator bg-overlay px-3 py-1.5 text-xs"
            onChange={(e) => setTier(e.target.value)}
            placeholder="Tier"
            value={tier}
          />
          <input
            className="w-28 rounded-md border border-separator bg-overlay px-3 py-1.5 font-mono text-xs"
            onChange={(e) => setArr(e.target.value)}
            placeholder="ARR"
            type="number"
            value={arr}
          />
          <button
            className="rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-accent-foreground"
            type="submit"
          >
            Add Customer
          </button>
        </form>

        <div className="mt-4 overflow-hidden rounded-lg border border-separator bg-overlay">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-separator bg-surface text-muted">
              <tr>
                <th className="px-3 py-2 font-medium">Name</th>
                <th className="px-3 py-2 font-medium">Domain</th>
                <th className="px-3 py-2 font-medium">Tier</th>
                <th className="px-3 py-2 font-medium">ARR</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-separator">
              {customers.map((c) => (
                <tr
                  key={c.id}
                  className="cursor-pointer hover:bg-default/60"
                  onClick={() => {
                    setSelected(c);
                    setShareMsg(null);
                  }}
                >
                  <td className="px-3 py-2 font-medium">{c.name}</td>
                  <td className="px-3 py-2 font-mono text-muted">{c.domain || "—"}</td>
                  <td className="px-3 py-2">{c.tier || "—"}</td>
                  <td className="px-3 py-2 font-mono">${c.arr.toLocaleString()}</td>
                </tr>
              ))}
              {customers.length === 0 && (
                <tr>
                  <td className="px-4 py-8 text-center text-muted" colSpan={4}>
                    No customers yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {selected && (
        <aside className="w-96 shrink-0 border-l border-separator bg-surface p-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">{selected.name}</h2>
            <button
              className="text-xs text-muted hover:text-foreground"
              onClick={() => setSelected(null)}
              type="button"
            >
              Close
            </button>
          </div>
          <p className="mt-1 font-mono text-xs text-muted">
            {selected.domain} · {selected.tier} · ${selected.arr.toLocaleString()} ARR
          </p>

          <form className="mt-4 space-y-2" onSubmit={createReqAndShare}>
            <label className="block text-xs font-semibold text-muted" htmlFor="cust-req">
              Log Customer Request & Generate Shared Progress Link
            </label>
            <textarea
              id="cust-req"
              className="h-24 w-full resize-none rounded-md border border-separator bg-background p-2.5 text-xs"
              onChange={(e) => setReqBody(e.target.value)}
              placeholder="Describe the customer's request…"
              required
              value={reqBody}
            />
            <button
              className="w-full rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-accent-foreground"
              type="submit"
            >
              Save Request & Create Share Link
            </button>
          </form>

          {shareMsg && (
            <div className="mt-3 break-all rounded-md border border-accent/40 bg-accent/10 p-2.5 font-mono text-[11px] text-foreground">
              {shareMsg}
            </div>
          )}
        </aside>
      )}
    </div>
  );
}