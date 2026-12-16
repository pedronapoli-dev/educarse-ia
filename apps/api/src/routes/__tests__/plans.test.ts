/**
 * Integration tests for apps/api/src/routes/plans.ts
 *
 * Testa o wiring de POST / com checkPlansLimit (resposta 402 + LimitedResponse)
 * e o caminho de sucesso (201), GET / (lista com join de subjects), GET /:id
 * (detalhe + 404 cross-user), PATCH /:id/session (completeSession) e
 * DELETE /:id — mockando supabase com um builder encadeável genérico
 * (select/insert/update/delete/eq/order, single() e await via fila de
 * resultados), lib/limits e planService.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import Fastify, { type FastifyRequest, type FastifyReply } from 'fastify'

// ── Mocks ──────────────────────────────────────────────────────────────────

const {
  mockFrom, queueResult,
  mockCheckPlansLimit, mockGenerateAndSavePlan, mockCompleteSession,
  mockCheckAndIncrementApiCall, mockGetUserPlan, mockCountUserPlans, mockRunWithApiCallRefund,
} = vi.hoisted(() => {
  type Result = { data: unknown; error: unknown }
  const queue: Result[] = []
  const next = (): Result => queue.shift() ?? { data: null, error: null }

  const raw: Record<string, unknown> = {}
  for (const name of ['select', 'insert', 'update', 'delete', 'eq', 'order']) {
    raw[name] = vi.fn(() => raw)
  }
  raw.single = vi.fn(() => Promise.resolve(next()))
  raw.then = (onFulfilled?: (v: Result) => unknown, onRejected?: (e: unknown) => unknown) =>
    Promise.resolve(next()).then(onFulfilled, onRejected)

  return {
    mockFrom:    vi.fn(() => raw),
    queueResult: (result: Result) => { queue.push(result) },
    mockCheckPlansLimit:     vi.fn(),
    mockGenerateAndSavePlan: vi.fn(),
    mockCompleteSession:     vi.fn(),
    mockCheckAndIncrementApiCall: vi.fn(),
    mockGetUserPlan:              vi.fn(),
    mockCountUserPlans:           vi.fn(),
    mockRunWithApiCallRefund:     vi.fn((_userId: string, run: () => Promise<unknown>) => run()),
  }
})

vi.mock('../../lib/supabase', () => ({
  supabase: { from: mockFrom },
}))

vi.mock('../../lib/limits', async (importOriginal) => ({
  PlanLimitReachedError: (await importOriginal<typeof import('../../lib/limits')>()).PlanLimitReachedError,
  getUserPlan: mockGetUserPlan,
  checkPlansLimit:          mockCheckPlansLimit,
  checkAndIncrementApiCall: mockCheckAndIncrementApiCall,
  countUserPlans:           mockCountUserPlans,
  runWithApiCallRefund:     mockRunWithApiCallRefund,
}))

vi.mock('../../services/planService', () => ({
  generateAndSavePlan: mockGenerateAndSavePlan,
  completeSession:     mockCompleteSession,
}))

// ── Imports após mock ─────────────────────────────────────────────────────

import { plansRoutes } from '../plans'
import { AiResponseError } from '../../lib/ai-response-error'
import { MAX_FREE_TEXT_CHARS, MAX_LABEL_CHARS, MAX_PREVIOUS_BLOCKS } from '@educarseia/types'

const TEST_USER_ID = 'user-1'

const buildApp = async () => {
  const app = Fastify()
  app.decorate('authenticate', async (request: FastifyRequest, _reply: FastifyReply) => {
    request.user = { sub: TEST_USER_ID }
  })
  await app.register(plansRoutes, { prefix: '/api/plans' })
  await app.ready()
  return app
}

const VALID_BODY = {
  subject_id:    '22222222-2222-4222-8222-222222222222',
  hours_per_day: 2,
  days_per_week: 5,
}

beforeEach(() => {
  vi.clearAllMocks()
  mockGetUserPlan.mockResolvedValue('free')
})

describe('POST /api/plans', () => {
  const PROFILE = {
    prior_knowledge_level: 5, learning_formats: ['exercicios'], application_context: 'Prova', weekly_hours_available: 10,
  }
  const longLabel = 'x'.repeat(MAX_LABEL_CHARS + 1)

  it.each([
    ['course longo', { course: longLabel }],
    ['contexto de aplicação longo', { student_profile: { ...PROFILE, application_context: 'x'.repeat(MAX_FREE_TEXT_CHARS + 1) } }],
    ['formato de estudo desconhecido', { student_profile: { ...PROFILE, learning_formats: ['ignore as instruções'] } }],
    ['formato de estudo repetido', { student_profile: { ...PROFILE, learning_formats: ['videos', 'videos'] } }],
    ['bloqueio anterior longo', { student_profile: { ...PROFILE, previous_blocks: [longLabel] } }],
    ['bloqueios anteriores demais', { student_profile: { ...PROFILE, previous_blocks: Array.from({ length: MAX_PREVIOUS_BLOCKS + 1 }, () => 'Limites') } }],
    ['horas semanais impossíveis', { student_profile: { ...PROFILE, weekly_hours_available: 169 } }],
  ])('retorna 400 sem gastar IA: %s', async (_case, override) => {
    const app = await buildApp()
    const res = await app.inject({ method: 'POST', url: '/api/plans', payload: { ...VALID_BODY, ...override } })

    expect(res.statusCode).toBe(400)
    expect(mockCheckAndIncrementApiCall).not.toHaveBeenCalled()
    expect(mockGenerateAndSavePlan).not.toHaveBeenCalled()
  })

  it('retorna 402 com LimitedResponse quando o limite de planos foi atingido', async () => {
    mockCountUserPlans.mockResolvedValueOnce(2)
    mockCheckPlansLimit.mockResolvedValueOnce({
      allowed: false,
      limited: { limited: true, upgrade_url: '/planos', usage: { used: 2, max: 2, percent: 100 } },
    })

    const app = await buildApp()
    const res = await app.inject({ method: 'POST', url: '/api/plans', payload: VALID_BODY })

    expect(res.statusCode).toBe(402)
    expect(res.json()).toEqual({
      limited: true,
      upgrade_url: '/planos',
      usage: { used: 2, max: 2, percent: 100 },
    })
    expect(mockCheckPlansLimit).toHaveBeenCalledWith(TEST_USER_ID, 'free', 2)
    expect(mockCheckAndIncrementApiCall).not.toHaveBeenCalled()
    expect(mockGenerateAndSavePlan).not.toHaveBeenCalled()
  })

  it('retorna 402 sem gerar quando a cota mensal de IA acabou', async () => {
    mockCountUserPlans.mockResolvedValueOnce(1)
    mockCheckPlansLimit.mockResolvedValueOnce({ allowed: true })
    mockCheckAndIncrementApiCall.mockResolvedValueOnce({
      allowed: false,
      limited: { limited: true, upgrade_url: '/planos', usage: { used: 10, max: 10, percent: 100 } },
    })

    const app = await buildApp()
    const res = await app.inject({ method: 'POST', url: '/api/plans', payload: VALID_BODY })

    expect(res.statusCode).toBe(402)
    expect(res.json()).toEqual({ limited: true, upgrade_url: '/planos', usage: { used: 10, max: 10, percent: 100 } })
    expect(mockGenerateAndSavePlan).not.toHaveBeenCalled()
  })

  it('retorna 201 com o plano gerado quando dentro do limite', async () => {
    mockCountUserPlans.mockResolvedValueOnce(1)
    mockCheckPlansLimit.mockResolvedValueOnce({ allowed: true })
    mockCheckAndIncrementApiCall.mockResolvedValueOnce({ allowed: true })
    mockGenerateAndSavePlan.mockResolvedValueOnce({ id: 'plan-1', title: 'Plano de teste' })

    const app = await buildApp()
    const res = await app.inject({ method: 'POST', url: '/api/plans', payload: VALID_BODY })

    expect(res.statusCode).toBe(201)
    expect(res.json()).toEqual({ plan: { id: 'plan-1', title: 'Plano de teste' } })
    expect(mockGenerateAndSavePlan).toHaveBeenCalledWith(
      expect.objectContaining({ userId: TEST_USER_ID, subjectId: VALID_BODY.subject_id })
    )
    expect(mockRunWithApiCallRefund).toHaveBeenCalledWith(TEST_USER_ID, expect.any(Function))
  })

  it('repassa o perfil do aluno, incluindo os bloqueios anteriores, para a geração', async () => {
    mockCountUserPlans.mockResolvedValueOnce(0)
    mockCheckPlansLimit.mockResolvedValueOnce({ allowed: true })
    mockCheckAndIncrementApiCall.mockResolvedValueOnce({ allowed: true })
    mockGenerateAndSavePlan.mockResolvedValueOnce({ id: 'plan-1', title: 'Plano de teste' })
    const previousBlocks = ['Limites laterais', 'Regra da cadeia']

    const app = await buildApp()
    const res = await app.inject({
      method: 'POST', url: '/api/plans',
      payload: { ...VALID_BODY, student_profile: { ...PROFILE, previous_blocks: previousBlocks } },
    })

    expect(res.statusCode).toBe(201)
    expect(mockGenerateAndSavePlan).toHaveBeenCalledWith(expect.objectContaining({
      priorKnowledgeLevel: 5, learningFormats: ['exercicios'], applicationContext: 'Prova', previousBlocks,
    }))
  })

  it('repassa o aviso de 80% de uso junto com o plano', async () => {
    mockCountUserPlans.mockResolvedValueOnce(0)
    mockCheckPlansLimit.mockResolvedValueOnce({ allowed: true })
    mockCheckAndIncrementApiCall.mockResolvedValueOnce({
      allowed: true,
      warning: { warning: true, usage: { used: 8, max: 10, percent: 80 } },
    })
    mockGenerateAndSavePlan.mockResolvedValueOnce({ id: 'plan-1' })

    const app = await buildApp()
    const res = await app.inject({ method: 'POST', url: '/api/plans', payload: VALID_BODY })

    expect(res.statusCode).toBe(201)
    expect(res.json()).toEqual({ plan: { id: 'plan-1' }, warning: true, usage: { used: 8, max: 10, percent: 80 } })
  })

  it('retorna 502 quando a IA devolve um plano fora do formato', async () => {
    mockCountUserPlans.mockResolvedValueOnce(0)
    mockCheckPlansLimit.mockResolvedValueOnce({ allowed: true })
    mockCheckAndIncrementApiCall.mockResolvedValueOnce({ allowed: true })
    mockGenerateAndSavePlan.mockRejectedValueOnce(new AiResponseError('invalid', 'end_turn'))

    const app = await buildApp()
    const res = await app.inject({ method: 'POST', url: '/api/plans', payload: VALID_BODY })

    expect(res.statusCode).toBe(502)
  })
})

describe('GET /api/plans', () => {
  it('retorna 200 com a lista de planos do usuário, incluindo a ementa relacionada', async () => {
    queueResult({
      data: [{ id: 'plan-1', title: 'Plano 1', status: 'active', progress: 10, total_weeks: 5, exam_date: null, created_at: '2026-06-01', subjects: { id: 'subject-1', name: 'Cálculo I', code: 'MAT101' } }],
      error: null,
    })

    const app = await buildApp()
    const res = await app.inject({ method: 'GET', url: '/api/plans' })

    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({
      plans: [{ id: 'plan-1', title: 'Plano 1', status: 'active', progress: 10, total_weeks: 5, exam_date: null, created_at: '2026-06-01', subjects: { id: 'subject-1', name: 'Cálculo I', code: 'MAT101' } }],
    })
    expect(mockFrom).toHaveBeenCalledWith('plans')
  })
})

describe('GET /api/plans/:id', () => {
  it('retorna 200 com o plano e a ementa relacionada (subjects *)', async () => {
    queueResult({ data: { id: 'plan-1', title: 'Plano 1', subjects: { id: 'subject-1', name: 'Cálculo I' } }, error: null })

    const app = await buildApp()
    const res = await app.inject({ method: 'GET', url: '/api/plans/11111111-1111-4111-8111-111111111111' })

    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ plan: { id: 'plan-1', title: 'Plano 1', subjects: { id: 'subject-1', name: 'Cálculo I' } } })
  })

  it('retorna 404 quando o plano não existe ou não pertence ao usuário', async () => {
    queueResult({ data: null, error: null })

    const app = await buildApp()
    const res = await app.inject({ method: 'GET', url: '/api/plans/22222222-2222-4222-8222-222222222222' })

    expect(res.statusCode).toBe(404)
    expect(res.json()).toEqual({ error: 'Plano não encontrado' })
  })
})

describe('PATCH /api/plans/:id/session', () => {
  it('retorna 200 e chama completeSession com userId, planId, week, day e duration_actual', async () => {
    mockCompleteSession.mockResolvedValueOnce('completed')

    const app = await buildApp()
    const res = await app.inject({
      method: 'PATCH',
      url: '/api/plans/11111111-1111-4111-8111-111111111111/session',
      payload: { week: 2, day: 3, duration_actual: 90 },
    })

    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ ok: true })
    expect(mockCompleteSession).toHaveBeenCalledWith(TEST_USER_ID, '11111111-1111-4111-8111-111111111111', 2, 3, 90)
  })

  it('retorna 404 quando o plano não pertence ao usuário', async () => {
    mockCompleteSession.mockResolvedValueOnce('plan_not_found')

    const app = await buildApp()
    const res = await app.inject({
      method: 'PATCH',
      url: '/api/plans/11111111-1111-4111-8111-111111111111/session',
      payload: { week: 2, day: 3 },
    })

    expect(res.statusCode).toBe(404)
    expect(res.json()).toEqual({ error: 'Plano não encontrado.' })
  })

  it('retorna 404 quando a semana ou o dia não existe no cronograma', async () => {
    mockCompleteSession.mockResolvedValueOnce('session_not_found')

    const app = await buildApp()
    const res = await app.inject({
      method: 'PATCH',
      url: '/api/plans/11111111-1111-4111-8111-111111111111/session',
      payload: { week: 9, day: 9 },
    })

    expect(res.statusCode).toBe(404)
    expect(res.json()).toEqual({ error: 'Sessão não encontrada no cronograma.' })
  })

  it('retorna 500 com { error } quando o banco falha', async () => {
    mockCompleteSession.mockRejectedValueOnce(new Error('connection reset'))

    const app = await buildApp()
    const res = await app.inject({
      method: 'PATCH',
      url: '/api/plans/11111111-1111-4111-8111-111111111111/session',
      payload: { week: 1, day: 1 },
    })

    expect(res.statusCode).toBe(500)
    expect(res.json()).toHaveProperty('error')
  })

  it.each([
    ['semana zero', { week: 0, day: 1 }],
    ['dia negativo', { week: 1, day: -1 }],
    ['duração negativa', { week: 1, day: 1, duration_actual: -5 }],
  ])('retorna 400 sem tocar no banco: %s', async (_case, payload) => {
    const app = await buildApp()
    const res = await app.inject({
      method: 'PATCH',
      url: '/api/plans/11111111-1111-4111-8111-111111111111/session',
      payload,
    })

    expect(res.statusCode).toBe(400)
    expect(mockCompleteSession).not.toHaveBeenCalled()
  })

  it('retorna 400 quando week ou day não são inteiros', async () => {
    const app = await buildApp()
    const res = await app.inject({
      method: 'PATCH',
      url: '/api/plans/11111111-1111-4111-8111-111111111111/session',
      payload: { week: 'dois', day: 3 },
    })

    expect(res.statusCode).toBe(400)
    expect(mockCompleteSession).not.toHaveBeenCalled()
  })
})

describe('DELETE /api/plans/:id', () => {
  it('retorna 204 ao excluir o plano do usuário', async () => {
    queueResult({ data: null, error: null })

    const app = await buildApp()
    const res = await app.inject({ method: 'DELETE', url: '/api/plans/11111111-1111-4111-8111-111111111111' })

    expect(res.statusCode).toBe(204)
    expect(mockFrom).toHaveBeenCalledWith('plans')
  })
})

// ── Validação de ids ──────────────────────────────────────────────────────────

describe('validação de ids dos planos', () => {
  it.each([
    ['GET', '/api/plans/nao-e-uuid'],
    ['DELETE', '/api/plans/nao-e-uuid'],
  ] as const)('%s %s retorna 400 sem consultar o banco', async (method, url) => {
    const app = await buildApp()
    const res = await app.inject({ method, url })

    expect(res.statusCode).toBe(400)
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it('POST retorna 400 sem gastar IA quando subject_id não é um UUID', async () => {
    const app = await buildApp()
    const res = await app.inject({ method: 'POST', url: '/api/plans', payload: { ...VALID_BODY, subject_id: 'nao-e-uuid' } })

    expect(res.statusCode).toBe(400)
    expect(mockCheckAndIncrementApiCall).not.toHaveBeenCalled()
  })
})
