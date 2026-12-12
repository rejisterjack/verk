# Accessibility

Verk targets WCAG 2.1 AA across the app, in both themes.

## What is enforced

- **Contrast**: every text/background pair in the design system stays at or
  above 4.5:1 in light *and* dark themes. Palette changes must re-verify this
  (an oklch→luminance computation plus a Lighthouse a11y snapshot) before
  landing — see the VERK DESIGN SYSTEM header in `styles/globals.css`.
- **Semantic, keyboard-first UI**: HeroUI v3 (react-aria) primitives
  throughout — no raw buttons, selects, checkboxes or textareas — so focus
  management, roles, and labels come from the component layer.
- **Keyboard access to the core workflows**: `J`/`K` focus movement on the
  issue list, `X` select, `S`/`P`/`A` pickers, `G then <key>` navigation, the
  ⌘K command menu, `M` to pick up a board card with arrows and Enter/Space to
  move and drop, and `?` to list every shortcut. The registry lives in
  `lib/shortcuts/registry.ts`; the in-app help is the source of truth.
- **Theming without flashes**: theme and density are personal settings,
  applied before first paint.

## How it is checked

- Lighthouse accessibility audits during UI work — part of the contribution
  gates in [CONTRIBUTING.md](../CONTRIBUTING.md) and [AGENTS.md](../AGENTS.md).
- The design-token discipline that keeps the component layer on semantic
  utilities (zero raw color literals) — contrast is a property of the palette,
  not of each screen.
- Component tests for the shared form controls (the `select-field-form` and
  form result/failure suites).

## Known limitations

- Long-form user content (document Markdown) is rendered, not audited: an
  author can still write an inaccessible document.
- The rich-text editors (Tiptap) inherit their own accessibility behavior;
  Verk wires labels and shortcuts around them.
- Screen-reader coverage is best-effort.

## Reporting

Open an issue with the page, the assistive technology, and what happened.
Accessibility bugs are treated like other bugs, not as enhancements.
