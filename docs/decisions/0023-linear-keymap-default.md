# ADR 0023 — The Linear keymap is the default

- **Status**: accepted
- **Date**: 2026-12

## Context

Verk's chords were written before parity was the goal. Some differ from Linear's by choice
(`G B` opens the board here and the backlog there), some by omission (`I` assign to me, `L` labels,
`⇧E` estimate, `⇧D` due date, `⇧P` project, `⇧C` cycle, `⇧S` subscribe, `⌘B` list/board, `⇧V`
display options, the `O` pickers, the inbox and triage keys), and one letter means two things:
`M` picks up a board card here and starts a relation chord there
([`lib/shortcuts/registry.ts`](../../lib/shortcuts/registry.ts)). A team that switches should not
have to relearn its hands; the people already using Verk should not lose theirs either.

## Decision

- **Two keymaps, one registry.** `lib/shortcuts/keymap.ts` holds `linear` and `classic` as data;
  [`keyboard-shell.tsx`](../../components/app/keyboard-shell.tsx) and the list, board and inbox
  handlers read the active one. `linear` is the default for new accounts.
- **The conflicts resolve in Linear's favour on the `linear` map:** `G B` is the backlog and the
  board toggles with `⌘/Ctrl B`; `M` followed by `R`, `B` or `X` relates issues, and the board's
  keyboard move moves to `⌘/Ctrl M`.
- **A preference, not a flag.** Account → Preferences → Keyboard offers "Linear" and "Classic
  Verk"; the `?` help dialog shows the active map, so nobody has to guess.
- **Both maps are tested.** The Playwright keymap spec runs its chords under each preference.

## Consequences

- Existing users keep their hands; they are told once, in the release notes, that the default
  changed and where to switch back.
- The registry stays the single source for the help dialog and the tests, whichever map is active.
- Linear adds or changes a chord from time to time; the keymap is re-diffed with the rest of the
  reference, quarterly.
