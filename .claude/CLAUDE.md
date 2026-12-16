# educar-se-ia — Project Instructions

> Frontend and design system rules live in `apps/web/CLAUDE.md`, loaded when working under `apps/web/`.

## Project

**educar-se-ia** — AI-powered study plan generator that transforms academic syllabi (ementas) into personalized study plans. Turborepo monorepo: Next.js 16 frontend + Fastify 5.8 API + Supabase (PostgreSQL, Auth, RLS) + Stripe payments + Anthropic Claude AI.

**Pedagogical foundation:** Freire (autonomy), Piaget (constructivism), Vygotsky (ZDP/scaffolding), Bloom (taxonomy + mastery learning), Darcy Ribeiro (integral education), Sweller (cognitive load), Ebbinghaus (spaced repetition). These are not decorative — every prompt, schedule field, and UI element reflects them.

## Design Decisions to Preserve

- **SkillRouter:** Always route through routeSkill() — never hardcode prompts in routes.
- **MCP = internal tools:** TypeScript functions exposed via Anthropic tool_use, not external MCP servers.
- **SM-2 is pre-computed:** Injected into prompt context BEFORE generation, not called by Claude during.
- **Phase 1 vs Phase 2:** checkin/recalibrate support manual data (no plan_id) AND MCP-backed (with plan_id).
- **Schedule is denormalized JSONB:** Full plan schedule in plans.schedule. Completions tracked in BOTH study_sessions table AND JSONB.
- **Limit enforcement:** Always use `checkPlansLimit()` / `checkAndIncrementApiCall()` from `lib/limits.ts`. Return 402 with `LimitedResponse` shape. Never hard-block without upgrade URL.
- **Cooldown enforcement:** Always use `claimSkillUsage()` / `releaseSkillUsage()` / `runWithSkillUsage()` from `lib/cooldowns.ts` for checkin/recalibrate. Return 429 with `CooldownResponse` shape. Claim BEFORE `checkAndIncrementApiCall` (the claim checks and records atomically in Postgres); release it if the quota check fails, and run the skill inside `runWithSkillUsage` so a failed run gives the claim back.
- **Plan limit is re-checked on write:** `generateAndSavePlan` inserts through the `create_plan_within_limit` RPC and throws `PlanLimitReachedError` when a concurrent request took the last slot; the route turns it into the same 402 `LimitedResponse`.
- **Graceful degradation:** 402 → `ApiLimitError` on frontend → `limitError` in `useAsyncAction` → `LimitReachedBlock` component. 429 cooldown → `ApiCooldownError` → `cooldownError` → `CooldownNotice` component. Generic errors stay in `error` state. Never mix these.
- **NUNCA UTILIZE GAMBIARRAS TÉCNICAS** — Always find root cause, apply structurally correct solution.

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

### Supabase
- Frontend: `createBrowserClient` from `@supabase/ssr`
- Backend: `createClient` with `SUPABASE_SERVICE_ROLE_KEY`
- Always filter by `user_id` in backend queries

### Errors
- Return `{ error: string }` consistently
- Proper HTTP codes (201 create, 204 delete, 402 limit)
- Never swallow errors

### Language
- Code: English
- User-facing strings: Portuguese (pt-BR)

## Backlog

Open work lives in the private GitHub Project "educar-se-ia backlog" (`gh project item-list 1 --owner pedronapoli-dev --format json`); its README has the fields and rules.
- Unfixed security findings and prod work are **private drafts**: never put their details in public issues, PRs or commits before the fix ships.
- PRs list `Closes #N` for each issue they fix. Anything found but not fixed becomes a new item, not a memory note.

## Environment & Deploy

Env vars: `apps/api/.env.example`, `apps/web/.env.example`; prod values and Stripe price ids in `DEPLOY.md`.

## CI/CD

- CI (`.github/workflows/ci.yaml`) runs `type-check`, `lint`, `test`, `build` (Node 24), integration tests and E2E on every PR and push to `main`; `main` requires the `ci` check.
- Non-trivial changes: feature branch + PR; verify UI on the Vercel preview of the PR. Trivial fixes may go straight to `main`.
- CD: Vercel (apps/web) and Railway (apps/api) auto-deploy from `main`.
