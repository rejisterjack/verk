<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Verk — agent working guide

## Design system (non-negotiable)

The canonical reference is the **"VERK DESIGN SYSTEM" header at the top of `styles/globals.css`**. Read it before styling anything. Rules that keep the app consistent:

- **Colors**: use semantic utilities only (`bg-background/surface/overlay/default`, `text-foreground/muted`, `border-separator`, `bg-accent/text-accent` + opacity steps, `text-danger/warning/success`). Never hex, `oklch()` literals, or Tailwind palette classes (`gray-*` et al) in components. The audit is currently at zero violations — keep it there.
- **Radius**: `rounded-md` 6px controls (incl. dropdowns + items) · `rounded-lg` 8px cards · `rounded-xl` 12px panels/dialogs · `rounded-full` true pills only. Custom CSS uses tokens `--radius-control/card/panel`.
- **HeroUI defaults are pre-normalized globally** (buttons/inputs/selects/dropdowns/modals + the `--radius` token rebased to 2px). **Do not add per-instance radius/density overrides** to HeroUI components — fix the global rule instead.
- **Elevation**: three warm-ink shadow tokens; Tailwind's `shadow-*` utilities are already remapped to the palette tint.
- **Changing palette tokens?** Every text/background pair must stay ≥ 4.5:1 (WCAG AA) in **both** themes — verify with a quick oklch→luminance computation (see git history for the audit script pattern) and a Lighthouse a11y snapshot. Dark needs its own semantic overrides; don't let `--danger/--warning/--success` inherit light values.

## Dev environment trap: stale chunks / zombie service worker

If a code change seems to "not apply" (old styling, old logic running), suspect stale assets before suspecting the code:

1. Check `navigator.serviceWorker.controller` in the console — if a SW controls the page **in dev**, it's serving precached chunks. `PwaProvider` self-heals this on mount (unregister + clear caches); a hard reload (⌘⇧R) also clears it.
2. Turbopack occasionally serves stale chunks on soft reloads. Verify with an `ignoreCache` reload (or DevTools "Disable cache") before concluding a fix is broken.
3. When verifying CSS live, always **measure computed styles** (`getComputedStyle`) — never trust "it looks right" across reloads.

## HeroUI v3 gotchas

- `SelectField` (`components/ui/select-field.tsx`) forwards `name` to the native hidden select — that's what makes forms submit and satisfies the form-field id/name audit. Keep it.
- The dev-only `PressResponder ... without a pressable child` warning is a known HeroUI/react-aria reconnect race; it's filtered by `components/dev-warning-filters.tsx`. Don't chase it.
- **PATCH wire shapes matter**: `/api/teams/{id}/issues/{id}` routes `{status, order}` (≤2 business keys) to `reorderIssue` (re-pairs workflow status); any extra key sends it down the generic `updateIssue` path, which does **not** re-pair `workflowStatusId` and causes column drift. Never add keys to reorder payloads.
- Column identity is workflow-keyed: `resolveIssueColumnKey` prefers `workflowStatusId` over `status`.

## Offline sync rules (`lib/offline/`)

- All issue writes flow through the IndexedDB outbox (`reorderIssueLocal` / `updateIssueLocal` + `sync-engine.ts`). Ops carry `baseRevision` → sent as `If-Match` for optimistic concurrency.
- Move/edit ops are **last-write-wins**: a new drag/quick-edit supersedes the issue's queued update/reorder ops. Comments/labels/drafts are additive — never superseded.
- On 409 for a move op the engine **rebases once** onto the server revision and retries; only a second conflict parks the issue for the manual keep-mine/keep-server dialog. Conflict-parked ops never re-enter the queue.
- Retries use `nextAttemptAt` scheduling — never `await sleep()` inline in the queue loop (one failing op must not block others).
- The cache self-heals stale seed rows on hydrate (`lib/offline/reconcile.ts`): rows whose number the server serves under a different id get evicted. Don't "fix" 404s by deleting the 404-drop logic.

## Board drag & drop (`components/board-view.tsx`)

Guards that must survive refactors: self-drop no-op (`over.id === active.id`), bounded collision detection (off-board drops cancel), Escape-to-cancel with `dragCancelledRef`, `columnKey` persisted through sync acks (via the op's top-level `columnKey`, never the payload), and the KeyboardSensor (M picks up, arrows move, Enter/Space drop).

## Gates — run before declaring anything done

```sh
npx tsc --noEmit && npx eslint <changed files> && npx vitest run   # 663 tests
```

Live-verify UI changes in the browser (computed styles + a Lighthouse snapshot for a11y-relevant work). Demo login: `demo@verk.dev` / `demo1234`. If you move demo data while testing, restore it.
