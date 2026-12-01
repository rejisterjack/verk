# Contributing to Verk

## Setup

```bash
cp .env.example .env
npm install
npm run db:migrate
npm run db:seed
npm run dev
```

## Checks

```bash
npm run lint
npx tsc --noEmit
npm test
```

## Scope

Keep PRs focused on the core product: issues, cycles, teams/RBAC, board/list, MCP, and the Vercel+Neon deploy story. Avoid adding Docker or unrelated product surface area.

## UI conventions

- The whole UI is [HeroUI v3](https://heroui.com) — no raw HTML buttons, selects, checkboxes or textareas. Use `Button`, `SelectField` (`components/ui/select-field`), `Checkbox`, `Input`/`TextField`.
- Server Components (pages with server actions) must import HeroUI form controls from `components/ui/form-controls` (a `"use client"` re-export) — importing `@heroui/react` directly in a server file breaks the production build.
