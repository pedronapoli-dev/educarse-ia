# educar-se-ia — Project Instructions

> Project rules for AI-assisted development. The canonical, current version is `.claude/CLAUDE.md`.

## Project

**educar-se-ia** — AI-powered study plan generator that transforms academic syllabi (ementas) into personalized study plans. Turborepo monorepo: Next.js 16 frontend + Fastify 5.8 API + Supabase (PostgreSQL, Auth, RLS) + Stripe payments + Anthropic Claude AI.

**Pedagogical foundation:** Freire (autonomy), Piaget (constructivism), Vygotsky (ZDP/scaffolding), Bloom (taxonomy + mastery learning), Darcy Ribeiro (integral education), Sweller (cognitive load), Ebbinghaus (spaced repetition). These are not decorative — every prompt, schedule field, and UI element reflects them.

## Structure

```
apps/web/          → @educarseia/web (Next.js App Router, React 18, Tailwind 3.4)
apps/api/          → @educarseia/api (Fastify 5.8, @fastify/jwt)
packages/types/    → @educarseia/types (shared types — single source of truth)
packages/config/   → shared configuration (tsconfig presets only for now)
```

## Design Decisions to Preserve

- **SkillRouter:** Always route through routeSkill() — never hardcode prompts in routes.
- **MCP = internal tools:** TypeScript functions exposed via Anthropic tool_use, not external MCP servers.
- **SM-2 is pre-computed:** Injected into prompt context BEFORE generation, not called by Claude during.
- **Phase 1 vs Phase 2:** checkin/recalibrate support manual data (no plan_id) AND MCP-backed (with plan_id).
- **Schedule is denormalized JSONB:** Full plan schedule in plans.schedule. Completions tracked in BOTH study_sessions table AND JSONB.
- **Limit enforcement:** Always use `checkPlansLimit()` / `checkAndIncrementApiCall()` from `lib/limits.ts`. Return 402 with `LimitedResponse` shape.

## Rules

### TypeScript
- `strict: true`, no `any` — use `unknown` + narrowing
- `import type` for type-only imports
- Shared types in `packages/types/src/index.ts` only — never duplicate
- Frontend: `import type { Plan } from '@/types'`
- Backend: `import type { Plan } from '@educarseia/types'`
- Union types over enums
- Always prefer arrow functions

### Naming
- Files: `kebab-case.ts`
- Components: `PascalCase`
- Functions/vars: `camelCase`
- Types: `PascalCase`, no `I` prefix
- Constants: `UPPER_SNAKE_CASE`
- API routes: `/api/plural-nouns`
- DB tables/columns: `snake_case`

### Frontend (Next.js)
- Server Components by default — `'use client'` only for state/effects/events
- Push `'use client'` as deep as possible
- Use typed API client (`lib/api.ts`) for backend calls
- Use `cn()` helper (clsx + tailwind-merge) for class composition
- No inline styles
- **Hooks before guards:** all hooks before any conditional return

### Backend (Fastify)
- Plugin architecture: ecosystem → custom → decorators → hooks → routes
- Routes → Services → Lib (SRP)
- `fastify-plugin` for shared decorators, scoped plugins for routes
- JSON Schema validation in route options
- `preHandler: [fastify.authenticate]` for protected routes
- Augment types: `declare module 'fastify'` for decorators

### Supabase
- Frontend: `createBrowserClient` from `@supabase/ssr`
- Backend: `createClient` with `SUPABASE_SERVICE_ROLE_KEY`
- Always filter by `user_id` in backend queries

### Errors
- Return `{ error: string }` consistently
- Proper HTTP codes (201 create, 204 delete, 402 limit)
- Never swallow errors

### SOLID
- Routes = HTTP, Services = logic, Lib = infra
- Extend via plugins, not modification
- Depend on `@educarseia/types` abstractions

### Language
- Code: English
- User-facing strings: Portuguese (pt-BR)

## Commands

```bash
npm run dev          # all apps in parallel (web :3000, api :3001)
npm run build        # production build with cache
npm run type-check   # TypeScript checks all packages
npm run lint         # lint all packages
```

## Environment Variables

See `apps/api/.env.example` and `apps/web/.env.example`.

## Deploy Targets
- Web: Vercel (root: apps/web)
- API: Railway (root: apps/api)
- DB: Supabase hosted
