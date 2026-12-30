import { useState } from "react";
import { Badge, Button } from "./UI";

// Deliberately separate from the authenticated app. A trial never opens a
// database, invokes an agent, writes credentials or enters the query cache.
const examples = [
  {
    product: "Ship Notes", key: "SHP-24", title: "Retry failed webhooks",
    goal: "Recover timed-out webhook deliveries without sending duplicate events.",
    decision: "Retry timeouts only. Never retry a 4xx. Deduplicate by delivery ID.",
    branch: "feat/shp-24-retry-webhooks",
    summary: "Added a retry worker and a delivery ID check before each attempt.",
    tests: "Timeout recovery and duplicate delivery tests passed.",
    risk: "A 4xx response has no dedicated regression test yet.",
    followUp: "Added a regression test for 4xx responses. The test passed with zero retries.",
  },
  {
    product: "Orbit", key: "ORB-8", title: "Keep drafts when the network drops",
    goal: "Let writers reopen a draft after losing connectivity.",
    decision: "Keep unsent text on this device until the writer confirms sync.",
    branch: "feat/orb-8-save-drafts",
    summary: "Drafts now survive a reload. Writers can choose when to send them.",
    tests: "Offline save and recovery tests passed.",
    risk: "Simultaneous edits on two devices still need testing.",
    followUp: "Tested simultaneous edits on two devices. Both drafts remained available for comparison.",
  },
];
type Trial = typeof examples[number] & {
  agent: string;
  stage: "Ready" | "In progress" | "Needs review" | "Changes requested" | "Done";
  draft: string;
  notes: string[];
};
const initial = (): Trial[] => examples.map(e => ({ ...e, agent: "Codex", stage: "Ready", notes: [], draft: "" }));

export function TrialWorkspace({ onExit }: { onExit: () => void }) {
  const [items, setItems] = useState(initial);
  const [index, setIndex] = useState(0);
  const task = items[index];
  const ready = task.stage === "Ready" || task.stage === "Changes requested";
  function edit(patch: Partial<Trial>) {
    setItems(prev => prev.map((item, i) => i === index ? { ...item, ...patch } : item));
  }
  return (
    <main className="flex-1 overflow-y-auto px-5 py-8 text-[13px]">
      <div className="mx-auto max-w-4xl">
        <header className="flex flex-wrap items-center gap-3 border-b border-separator pb-5">
          <span aria-hidden className="grid size-7 place-items-center rounded-lg bg-accent font-semibold text-accent-foreground">V</span>
          <h1 className="mr-auto text-[16px] font-semibold">Sample workspace</h1>
          <Button size="sm" variant="secondary" onClick={() => { setItems(initial()); setIndex(0); }}>Reset demo</Button>
          <Button size="sm" variant="primary" onClick={onExit}>Exit to setup</Button>
        </header>
        <p className="my-4 leading-relaxed text-muted">Try a handoff with simulated agents and results. Changes disappear when you exit. No account or storage is connected.</p>
        <div className="grid items-start gap-5 md:grid-cols-[230px_minmax(0,1fr)]">
          <section aria-label="Sample projects" className="space-y-2">
            {items.map((item,i) => (
              <button key={item.key} aria-pressed={i === index} onClick={() => setIndex(i)}
                className="block w-full rounded-lg border border-separator p-3 text-left hover:bg-default aria-pressed:border-accent aria-pressed:bg-accent-soft aria-pressed:text-accent-soft-foreground">
                <span className="block font-medium">{item.product}</span>
                <span className="mt-1 block text-[12px]">{item.key} · {item.stage}</span>
              </button>
            ))}
          </section>
          <section className="min-w-0 space-y-5 rounded-xl border border-separator bg-surface p-5">
            <div>
              <div role="status" className="flex items-center gap-2"><span className="font-mono text-[12px]">{task.key}</span><Badge tone={task.stage === "Done" ? "success" : "accent"}>{task.stage}</Badge></div>
              <h2 className="mt-2 text-[18px] font-semibold">{task.title}</h2>
              <p className="mt-1 text-muted">{task.goal}</p>
            </div>
            <div className="space-y-2 rounded-lg border border-separator bg-background p-4">
              <h3 className="font-semibold">Handoff brief</h3>
              <p>{task.decision}</p>
              <code className="block break-all text-[12px] text-muted">{task.branch}</code>
              {task.notes.map((note, i) => <p key={i} className="break-words"><strong>Review {i+1}</strong> · {note}</p>)}
            </div>
            {ready && <div className="flex flex-wrap items-center gap-3">
              <label>Agent <select className="ml-2 rounded-md border border-separator bg-field-background px-3 py-2" value={task.agent} onChange={e => edit({ agent: e.target.value })}>
                <option>Codex</option><option>Claude Code</option><option>Cursor</option>
              </select></label>
              <Button variant="primary" onClick={() => edit({ stage: "In progress" })}>Simulate handoff</Button>
            </div>}
            {task.stage === "In progress" && <>
              <p>{task.agent} has reserved this task. Other runs must wait until it is released.</p>
              <Button variant="primary" onClick={() => edit({ stage: "Needs review" })}>Simulate submission</Button>
            </>}
            {(task.stage === "Needs review" || task.stage === "Done") && <div className="space-y-3">
              <h3 className="font-semibold">{task.agent} · Example report</h3>
              <p>{task.summary}</p>
              <p>{task.tests}</p>
              {task.notes.length ? <div className="space-y-1 rounded-md bg-success-soft p-3 text-success-soft-foreground">
                <p className="font-medium">Follow-up to review {task.notes.length}</p>
                <p>{task.followUp}</p>
              </div> : <p className="rounded-md bg-warning-soft p-3 text-warning-soft-foreground">{task.risk}</p>}
              {task.stage === "Needs review" ? <>
                <label className="block">Feedback for the next run
                  <textarea className="mt-1 block w-full rounded-md border border-separator bg-field-background p-2" value={task.draft} maxLength={1000} onChange={event => edit({ draft: event.target.value })} placeholder="What should change?"/>
                </label>
                <div className="flex flex-wrap gap-2">
                  <Button variant="secondary" disabled={!task.draft.trim()} onClick={() => {
                    edit({ stage: "Changes requested", notes: [...task.notes,task.draft.trim()], draft: "" });
                  }}>Request changes</Button>
                  <Button variant="primary" onClick={() => { edit({ stage: "Done", draft: "" }); }}>Accept result</Button>
                </div>
              </> : <p className="font-medium text-success">Accepted. The report stays with the issue.</p>}
            </div>}
          </section>
        </div>
      </div>
    </main>
  );
}
