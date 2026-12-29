import { formatRevenue } from "../lib/localization";
import { CreateDialog } from "../components/Dialog";
import { useReportError } from "../components/Toast";
import { LoadError } from "../components/UI";
import { useState } from "react";
import { useOutletContext } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, type Team } from "../lib/api";
import { IconCustomers, IconLink, IconX } from "../components/Icons";
import { useToast } from "../components/Toast";
import { Avatar, Badge, Button, CopyButton, EmptyState, PageHeader, SkeletonRows } from "../components/UI";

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

  const [name, setName] = useState("");
  const [domain, setDomain] = useState("");
  const [tier, setTier] = useState("Enterprise");
  const [arr, setArr] = useState("50000");
  const [selectedId, setSelectedId] = useState<string | null>(null);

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

  const customers = customersQuery.data?.customers ?? [];
  const selected = customers.find((customer) => customer.id === selectedId);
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
                {formatRevenue(totalArr)}
              </div>
            </div>
            <div className="rounded-lg border border-separator bg-background p-4">
              <div className="text-[12px] font-medium text-muted">Enterprise Tier</div>
              <div className="mt-1 tabular-nums text-[24px] font-semibold tracking-tight text-foreground">
                {enterpriseCount}
              </div>
            </div>
          </div>

          {team.role!=="GUEST"&&<Demand key={team.id} team={team} tiers={[...new Set(customers.map(c=>c.tier).filter(Boolean))]} choose={setSelectedId}/>}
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
            <div className="verk-scroll-thin overflow-x-auto border-y border-separator">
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
                        onClick={() => setSelectedId(c.id)}
                      >
                        <td className="px-4 py-2.5">
                          <div className="flex items-center gap-2.5">
                            <Avatar name={c.name} size="sm" />
                            <button type="button" className="font-medium text-foreground hover:text-accent">
                              {c.name}
                            </button>
                          </div>
                        </td>
                        <td className="px-4 py-2.5 font-mono text-muted">{c.domain || "—"}</td>
                        <td className="px-4 py-2.5">
                          {c.tier ? (
                            <Badge tone={c.tier.toLowerCase() === "enterprise" ? "accent" : "neutral"}>
                              {c.tier}
                            </Badge>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono font-medium text-foreground">
                          {formatRevenue(c.arr)}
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
          <aside className="animate-verk-slide-in verk-scroll-thin flex w-full max-w-[380px] shrink-0 flex-col overflow-y-auto border-l border-separator bg-surface p-4 shadow-dialog sm:w-96">
            <div className="flex items-start justify-between gap-2 border-b border-separator pb-3">
              <div className="flex items-center gap-2.5">
                <Avatar name={selected.name} size="lg" />
                <div>
                  <h2 className="text-[14px] font-semibold text-foreground">{selected.name}</h2>
                  <p className="font-mono text-[11px] text-muted">
                    {selected.domain || "No domain"} · {formatRevenue(selected.arr)} ARR
                  </p>
                </div>
              </div>
              <button
                aria-label="Close customer details"
                className="rounded-md p-1 text-muted hover:bg-default hover:text-foreground"
                onClick={() => setSelectedId(null)}
                type="button"
              >
                <IconX size={14} />
              </button>
            </div>

            <CustomerDetails key={selected.id} teamId={team.id} customerId={selected.id} />
          </aside>
        )}
      </div>
    </div>
  );
}

interface Contact {
  id: string;
  name: string;
  email: string;
}

interface CustomerRequest {
  id: string;
  body: string;
  status: string;
  revision: number;
}

interface CustomerDetailsData extends Customer {
  revision: number;
  contacts: Contact[];
  requests: CustomerRequest[];
}

const inputStyle =
  "mt-1 w-full rounded-md border border-separator bg-field-background px-2 py-1.5 text-[12px]";

function CustomerDetails({ teamId, customerId }: { teamId: string; customerId: string }) {
  const root = `/api/teams/${teamId}/customers/${customerId}`;
  const qc = useQueryClient();
  const { toast } = useToast();
  const reportError = useReportError();
  const [reqBody, setReqBody] = useState("");
  const [shared, setShared] = useState<{ id: string; token: string } | null>(null);
  const [contact, setContact] = useState<Contact | null>(null);
  const queryKey = ["customer", teamId, customerId];
  const detail = useQuery({
    queryKey,
    queryFn: () => apiFetch<{ customer: CustomerDetailsData }>(root),
  });
  const refresh = async () => {await Promise.all([qc.invalidateQueries({queryKey}),qc.invalidateQueries({queryKey:["customer-demand",teamId]})])};
  const createRequest = useMutation({
    mutationFn: async () => {
      setShared(null);
      const req = await apiFetch<{ id: string;deduplicated?:boolean }>(`${root}/requests`, {
        method: "POST",
        body: JSON.stringify({ body: reqBody.trim() }),
      });
      setReqBody("");
      if (req.deduplicated) {
        await refresh();
        toast({ title: "Existing request kept. Its progress link is unchanged." });
        return;
      }
      const share = await apiFetch<{ token: string }>(
        `/api/teams/${teamId}/customers/requests/${req.id}/share`,
        {
          method: "POST",
          body: JSON.stringify({ expiresInDays: 30 }),
        },
      );
      // Sharing increments the revision. Load it before the first edit can start.
      await refresh();
      setShared({ id: req.id, token: share.token });
    },
    onError: (error) => {
      void refresh();
      reportError(error);
    },
    onSuccess: () => toast({ title: "Customer request logged", tone: "success" }),
  });
  const saveContact = useMutation({
    mutationFn: ({ id, body }: { id?: string; body?: FormData }) =>
      apiFetch(id ? `${root}/contacts/${id}` : `${root}/contacts`, {
        method: !body ? "DELETE" : id ? "PATCH" : "POST",
        body: body ? JSON.stringify(Object.fromEntries(body)) : undefined,
      }),
    onError: reportError,
    onSuccess: async () => {
      setContact(null);
      await refresh();
    },
  });
  if (detail.isError) return <LoadError query={detail} />;
  if (!detail.data) return <SkeletonRows count={3} />;
  const { contacts, requests } = detail.data.customer;
  return (
    <div className="space-y-4 text-[12px]">
      <form
        className="mt-4 space-y-2.5"
        onSubmit={(e) => {
          e.preventDefault();
          createRequest.mutate();
        }}
      >
        <label
          className="block text-[11px] font-semibold uppercase tracking-wider text-muted"
          htmlFor="cust-req"
        >
          Customer request
        </label>
        <textarea
          id="cust-req"
          disabled={createRequest.isPending}
          className="h-28 w-full resize-none rounded-lg border border-separator bg-field-background p-3 text-[12px] placeholder:text-muted focus:border-accent focus:outline-none"
          onChange={(e) => setReqBody(e.target.value)}
          placeholder="Describe the customer's request…"
          required
          value={reqBody}
        />
        <Button
          disabled={!reqBody.trim()}
          loading={createRequest.isPending}
          className="w-full"
          size="md"
          type="submit"
          variant="primary"
        >
          <IconLink size={13} />
          Save and share request
        </Button>
      </form>

      {shared && requests.some((request) => request.id === shared.id) && (
        <div className="mt-4 rounded-xl border border-accent/25 bg-accent-soft p-3 text-[12px] text-accent-soft-foreground">
          <div className="font-medium">Progress access expires in 30 days</div>
          <div className="mt-1.5 flex items-center justify-between gap-2 rounded-md border border-accent/20 bg-overlay px-2.5 py-1.5 font-mono text-[11px] text-foreground">
            <CopyButton label="Copy access code" value={shared.token} />
          </div>
        </div>
      )}

      <section className="space-y-2 border-t border-separator pt-3">
        <h3 className="font-semibold">Open requests ({requests.length})</h3>
        {requests.map((request) => (
          <RequestDetails key={request.id} request={request} root={root} refresh={refresh} />
        ))}
      </section>
      <section className="space-y-2 border-t border-separator pt-3">
        <div className="flex items-center justify-between">
          <h3 className="font-semibold">Contacts ({contacts.length})</h3>
          <Button onClick={() => setContact({ id: "", name: "", email: "" })}>Add contact</Button>
        </div>
        {contacts.map((person) => (
          <button
            key={person.id}
            type="button"
            className="block w-full rounded-md p-2 text-left hover:bg-default"
            onClick={() => setContact(person)}
          >
            {person.name}
            <span className="block break-all text-muted">{person.email}</span>
          </button>
        ))}
        {contact && (
          <form
            className="space-y-2"
            key={contact.id}
            onSubmit={(e) => {
              e.preventDefault();
              saveContact.mutate({ id: contact.id, body: new FormData(e.currentTarget) });
            }}
          >
            <label className="block">
              Contact name
              <input className={inputStyle} name="name" required defaultValue={contact.name} />
            </label>
            <label className="block">
              Contact email
              <input
                className={inputStyle}
                name="email"
                type="email"
                required
                defaultValue={contact.email}
              />
            </label>
            <div className="flex gap-2">
              <Button type="submit" variant="primary" loading={saveContact.isPending}>
                Save contact
              </Button>
              <Button onClick={() => setContact(null)}>Cancel</Button>
              {contact.id && (
                <Button
                  variant="ghost"
                  onClick={() => {
                    if (window.confirm("Remove this contact?")) saveContact.mutate({ id: contact.id });
                  }}
                >
                  Remove
                </Button>
              )}
            </div>
          </form>
        )}
      </section>
    </div>
  );
}

function RequestDetails({
  root,
  request,
  refresh,
}: {
  root: string;
  request: CustomerRequest;
  refresh: () => Promise<void>;
}) {
  const path = `${root}/requests/${request.id}`;
  const reportError = useReportError();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<{ body: string; revision: number } | null>(null);
  const history = useQuery({
    queryKey: ["request-history", path, request.revision],
    enabled: open,
    queryFn: () =>
      apiFetch<{ updates: Array<{ id: string; body: string; published: boolean }> }>(`${path}/updates`),
  });
  const change = useMutation({
    mutationFn: (action: "note" | "archive" | "publish") =>
      apiFetch(path, {
        method: action === "archive" ? "DELETE" : "PATCH",
        ifMatchRevision: draft?.revision ?? request.revision,
        body:
          action !== "archive"
            ? JSON.stringify({ updateBody: draft?.body.trim(), published: action==="publish" })
            : undefined,
      }),
    onError: (error) => {
      reportError(error);
      void refresh();
      void history.refetch();
    },
    onSuccess: async (_, action) => {
      setDraft(null);
      await refresh();
      if (action !== "archive") await history.refetch();
    },
  });
  const stale = draft && draft.revision !== request.revision;
  return (
    <details
      className="space-y-2 rounded-lg border border-separator bg-overlay p-3"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary className="cursor-pointer break-words font-medium">{request.body}</summary>
      {history.isError && <LoadError query={history} />}
      {history.data?.updates.map((item) => (
        <p key={item.id} className="break-words">
          <span className="text-muted">{item.published ? "Published" : "Internal"} &middot; </span>
          {item.body}
        </p>
      ))}
      <label className="block">
        Request update
        <textarea
          className={inputStyle}
          value={draft?.body ?? ""}
          disabled={change.isPending}
          onChange={(e) =>
            setDraft({ body: e.target.value, revision: draft?.revision ?? request.revision })
          }
        />
      </label>
      {stale && (
        <Button
          disabled={!history.isSuccess || history.isFetching}
          onClick={() => setDraft({ ...draft, revision: request.revision })}
        >
          Use latest revision after review
        </Button>
      )}
      <div className="flex gap-2">
        <Button
          disabled={!draft?.body.trim() || Boolean(stale) || change.isPending}
          onClick={() => change.mutate("note")}
        >
          Save internal note
        </Button>
        <Button disabled={!draft?.body.trim()||Boolean(stale)||change.isPending} onClick={()=>{if(window.confirm("Publish this update to everyone with the request progress link?"))change.mutate("publish")}}>Publish update</Button>
        <Button
          variant="ghost"
          disabled={Boolean(draft?.body) || change.isPending}
          onClick={() => {
            if (window.confirm("Archive this request and revoke its progress link?"))
              change.mutate("archive");
          }}
        >
          Archive request
        </Button>
      </div>
    </details>
  );
}

function Demand({team,tiers,choose}:{team:Team;tiers:string[];choose:(id:string)=>void}){
 const [status,setStatus]=useState("");const [tier,setTier]=useState("");const [priority,setPriority]=useState("");
 const params=new URLSearchParams();if(status)params.set("status",status);if(tier)params.set("tier",tier);if(priority)params.set("priority",priority);
 const q=useQuery({queryKey:["customer-demand",team.id,status,tier,priority],queryFn:()=>apiFetch<{customers:number;arr:number;requests:number;rows:Array<{id:string;name:string;arr:number;requests:number}>}>("/api/teams/"+team.id+"/customer-demand?"+params)});
 return <section className="space-y-2 rounded-lg border border-separator bg-background p-4 text-[13px]">
 <div className="flex flex-wrap items-center gap-2"><h2 className="font-semibold">Customer demand</h2>
 <select aria-label="Request status" className="rounded-md border border-separator bg-surface p-1" value={status} onChange={e=>setStatus(e.target.value)}><option value="">All statuses</option>{["OPEN","PLANNED","IN_PROGRESS","COMPLETED","CLOSED"].map(v=><option key={v}>{v}</option>)}</select>
 <select aria-label="Demand tier" className="rounded-md border border-separator bg-surface p-1" value={tier} onChange={e=>setTier(e.target.value)}><option value="">All tiers</option>{tiers.map(v=><option key={v}>{v}</option>)}</select>
 <select aria-label="Request priority" className="rounded-md border border-separator bg-surface p-1" value={priority} onChange={e=>setPriority(e.target.value)}><option value="">All priorities</option>{["URGENT","HIGH","MEDIUM","LOW","NONE"].map(v=><option key={v}>{v}</option>)}</select>
 </div>
 {q.isError?<LoadError query={q}/>:q.data&&<><p className="text-muted">{q.data.requests} requests · {q.data.customers} customers · {formatRevenue(q.data.arr)} ARR counted once per customer</p>
 <div className="max-h-48 overflow-auto">{q.data.rows.map(row=><button key={row.id} onClick={()=>choose(row.id)} className="flex w-full items-center justify-between gap-3 rounded-md p-1 text-start hover:bg-default"><span className="truncate">{row.name}</span><span className="shrink-0 tabular-nums">{row.requests} · {formatRevenue(row.arr)}</span></button>)}</div></>}
 </section>
}
