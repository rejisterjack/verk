"use client";

import { useActionState,useState } from "react";
import { useRouter } from "next/navigation";
import { CheckIcon,ClockIcon,XMarkIcon } from "@heroicons/react/24/outline";
import { triageIssueAction } from "@/lib/actions/issues";

const control="inline-flex h-7 items-center gap-1 rounded-md border border-separator bg-surface px-2 text-xs hover:bg-default disabled:opacity-50";

export function TriageDecision({teamSlug,issueId,revision}:{teamSlug:string;issueId:string;revision:number}) {
  const router=useRouter();
  const [canonical,setCanonical]=useState("");
  const [until,setUntil]=useState("1h");
  const [error,submit,pending]=useActionState(triageIssueAction.bind(null,teamSlug,issueId,revision),null);
  return <fieldset disabled={pending} aria-label="Triage decision" className="flex flex-wrap items-center gap-1.5">
    <form action={submit}>
      <button name="action" value="accept" className="inline-flex h-7 items-center gap-1 rounded-md bg-accent px-2 text-xs font-medium text-accent-foreground">
        <CheckIcon className="size-3.5"/>Accept
      </button>
    </form>
    <form action={submit} className="flex items-center gap-1">
      <select name="until" className={control} aria-label="Snooze until" value={until} onChange={event=>setUntil(event.target.value)}>
        <option value="1h">1 hour</option>
        <option value="1d">Tomorrow 9 AM</option>
        <option value="1w">Next week</option>
      </select>
      <button className={control} name="action" value="snooze"><ClockIcon className="size-3.5"/>Snooze</button>
    </form>
    <form action={submit} className="flex items-center gap-1">
      <input required name="canonical" aria-label="Duplicate of issue number" value={canonical}
        onChange={event=>setCanonical(event.target.value)} placeholder="Issue ID" className="h-7 w-24 rounded-md border border-separator bg-surface px-2 text-xs"/>
      <button className={control} name="action" value="duplicate">Duplicate</button>
    </form>
    <form action={submit}>
      <button className={control+" text-danger"} name="action" value="decline"><XMarkIcon className="size-3.5"/>Decline</button>
    </form>
    {pending && <span role="status" className="text-xs text-muted">Saving…</span>}
    {error && <p className="w-full text-xs text-danger" role="alert">{error} <button type="button" className="underline" onClick={()=>router.refresh()}>Refresh queue</button></p>}
  </fieldset>;
}
