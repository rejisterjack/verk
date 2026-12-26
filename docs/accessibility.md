# Accessibility

Verk targets WCAG 2.1 AA across the app, in both themes.

## What is enforced

- **Contrast**: every text/background pair in the design system stays at or
  above 4.5:1 in light *and* dark themes. Palette changes must re-verify this
  (an oklch→luminance computation plus a Lighthouse a11y snapshot) before
  landing — see the VERK DESIGN SYSTEM header in `styles/globals.css`.
- **Tinted labels**: a chip, badge or banner never puts a raw hue on its own
  tint. The theme derives a soft pair for each semantic colour (the hue at 15%
  over paper, the label pulled a quarter toward the ink): 5.4:1 or better in
  both themes and for every accent, where the raw hue measured 3.7–4.4:1.
- **One type scale**: 11px labels and meta, 12px controls and dense lists, 13px
  body rows, 14px forms, 16px and up for headings. Nothing smaller, no
  half-pixel steps — the only exceptions are monogram initials inside fixed
  avatar circles and the illustrative product mockups on the landing page.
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
- `tests/unit/design-scale.test.ts` enforces the measurable rules at the source:
  type sizes come from the scale, secondary ink is never muted below full
  strength, tinted badges use the soft pair, SVG chart labels stay on the scale,
  and the soft token pair is defined for both themes.
- `scripts/ui-audit.js` measures a live page in Chrome DevTools — overflow,
  control heights, target sizes, accessible names, radii, type scale, text
  contrast, truncation, heading order, the sticky bar and focus rings — as one
  JSON report. Paste it into the console of any signed-in page, or load it as
  the DevTools MCP's init script and evaluate `verkAudit()`.

## Known limitations

- Long-form user content (document Markdown) is rendered, not audited: an
  author can still write an inaccessible document.
- The rich-text editors (Tiptap) inherit their own accessibility behavior;
  Verk wires labels and shortcuts around them.
- Screen-reader coverage is best-effort.

## Reporting

Open an issue with the page, the assistive technology, and what happened.
Accessibility bugs are treated like other bugs, not as enhancements.
