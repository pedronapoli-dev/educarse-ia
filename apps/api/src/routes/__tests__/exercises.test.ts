/**
 * Integration tests for apps/api/src/routes/exercises.ts
 *
 * Testa POST /generate (wiring com checkAndIncrementApiCall — 402 +
 * LimitedResponse, 201 com/sem warning de 80%), GET / (gabarito só de
 * exercícios respondidos, 400 sem plan_id) e PATCH /:id/answer (resultado do
 * serviço, 400 fora do enum a|b|c|d) — mockando supabase com um builder encadeável genérico
 * (select/insert/update/delete/eq/order, single() e await via fila de
 * resultados), lib/limits e exerciseService.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import Fastify, { type FastifyRequest, type FastifyReply } from 'fastify'

// ── Mocks ──────────────────────────────────────────────────────────────────

const {
  mockFrom, queueResult,
  mockCheckAndIncrementApiCall, mockGetUserPlan, mockGenerateAndSaveExercises, mockAnswerExercise,
  mockIsPlanOwnedByUser,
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
    mockCheckAndIncrementApiCall: vi.fn(),
    mockGetUserPlan:              vi.fn(),
    mockGenerateAndSaveExercises: vi.fn(),
    mockAnswerExercise:           vi.fn(),
    mockIsPlanOwnedByUser:        vi.fn(),
  }
})

vi.mock('../../lib/supabase', () => ({
  supabase: { from: mockFrom },
}))

vi.mock('../../lib/limits', () => ({
  getUserPlan: mockGetUserPlan,
  checkAndIncrementApiCall: mockCheckAndIncrementApiCall,
  runWithApiCallRefund: (_userId: string, run: () => Promise<unknown>) => run(),
}))

vi.mock('../../lib/plan-ownership', () => ({
  isPlanOwnedByUser: mockIsPlanOwnedByUser,
}))

vi.mock('../../services/exerciseService', () => ({
  generateAndSaveExercises: mockGenerateAndSaveExercises,
  answerExercise:           mockAnswerExercise,
}))

// ── Imports após mock ─────────────────────────────────────────────────────

import { exercisesRoutes } from '../exercises'
import { MAX_LABEL_CHARS } from '@educarseia/types'

const TEST_USER_ID = 'user-1'

const buildApp = async () => {
  const app = Fastify()
  app.decorate('authenticate', async (request: FastifyRequest, _reply: FastifyReply) => {
    request.user = { sub: TEST_USER_ID }
  })
  await app.register(exercisesRoutes, { prefix: '/api/exercises' })
  await app.ready()
  return app
}

const VALID_BODY = {
  plan_id:      '11111111-1111-4111-8111-111111111111',
  topic:        'Derivadas',
  subject_name: 'Cálculo I',
}

beforeEach(() => {
  vi.clearAllMocks()
  mockIsPlanOwnedByUser.mockResolvedValue(true)
  mockGetUserPlan.mockResolvedValue('free')
})

describe('POST /api/exercises/generate', () => {
  const longLabel = 'x'.repeat(MAX_LABEL_CHARS + 1)

  it.each([
    ['tópico longo', { topic: longLabel }],
    ['tópico vazio', { topic: '' }],
    ['disciplina longa', { subject_name: longLabel }],
    ['curso longo', { course: longLabel }],
  ])('retorna 400 sem gastar IA: %s', async (_case, override) => {
    const app = await buildApp()
    const res = await app.inject({ method: 'POST', url: '/api/exercises/generate', payload: { ...VALID_BODY, ...override } })

    expect(res.statusCode).toBe(400)
    expect(mockCheckAndIncrementApiCall).not.toHaveBeenCalled()
    expect(mockGenerateAndSaveExercises).not.toHaveBeenCalled()
  })

  it('retorna 404 sem gastar cota quando o plano não pertence ao usuário', async () => {
    mockIsPlanOwnedByUser.mockResolvedValueOnce(false)

    const app = await buildApp()
    const res = await app.inject({ method: 'POST', url: '/api/exercises/generate', payload: VALID_BODY })

    expect(res.statusCode).toBe(404)
    expect(res.json()).toEqual({ error: 'Plano não encontrado.' })
    expect(mockCheckAndIncrementApiCall).not.toHaveBeenCalled()
    expect(mockGenerateAndSaveExercises).not.toHaveBeenCalled()
  })

  it('retorna 402 com LimitedResponse quando o limite de calls foi atingido', async () => {
    mockCheckAndIncrementApiCall.mockResolvedValueOnce({
      allowed: false,
      limited: { limited: true, upgrade_url: '/planos', usage: { used: 10, max: 10, percent: 100 } },
    })

    const app = await buildApp()
    const res = await app.inject({ method: 'POST', url: '/api/exercises/generate', payload: VALID_BODY })

    expect(res.statusCode).toBe(402)
    expect(res.json()).toEqual({
      limited: true,
      upgrade_url: '/planos',
      usage: { used: 10, max: 10, percent: 100 },
    })
    expect(mockGenerateAndSaveExercises).not.toHaveBeenCalled()
  })

  it('retorna 201 com warning quando uso atinge 80%', async () => {
    mockCheckAndIncrementApiCall.mockResolvedValueOnce({
      allowed: true,
      warning: { warning: true, usage: { used: 9, max: 10, percent: 90 } },
    })
    mockGenerateAndSaveExercises.mockResolvedValueOnce([{ id: 'ex-1' }])

    const app = await buildApp()
    const res = await app.inject({ method: 'POST', url: '/api/exercises/generate', payload: VALID_BODY })

    expect(res.statusCode).toBe(201)
    expect(res.json()).toEqual({
      exercises: [{ id: 'ex-1' }],
      warning: true,
      usage: { used: 9, max: 10, percent: 90 },
    })
  })

  it('retorna 201 sem warning quando uso está abaixo de 80%', async () => {
    mockCheckAndIncrementApiCall.mockResolvedValueOnce({ allowed: true })
    mockGenerateAndSaveExercises.mockResolvedValueOnce([{ id: 'ex-1' }])

    const app = await buildApp()
    const res = await app.inject({ method: 'POST', url: '/api/exercises/generate', payload: VALID_BODY })

    expect(res.statusCode).toBe(201)
    expect(res.json()).toEqual({ exercises: [{ id: 'ex-1' }] })
  })
})

describe('GET /api/exercises', () => {
  const QUESTION = {
    id: 'ex-1', plan_id: VALID_BODY.plan_id, user_id: TEST_USER_ID, topic: 'Derivadas',
    question: 'Derivada de x²?', options: [{ key: 'a', text: 'x' }, { key: 'b', text: '2x' }],
    type: 'conceitual', created_at: '2026-12-17T00:00:00Z',
  }
  const ANSWER_KEY = { answer: 'b', explanation: 'Regra da potência.' }

  it('não envia o gabarito de exercícios ainda não respondidos', async () => {
    queueResult({ data: [{ ...QUESTION, ...ANSWER_KEY, user_answer: null, answered_at: null }], error: null })

    const app = await buildApp()
    const res = await app.inject({ method: 'GET', url: '/api/exercises?plan_id=11111111-1111-4111-8111-111111111111' })

    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ exercises: [{ ...QUESTION, user_answer: null, answered_at: null }] })
    expect(res.body).not.toContain('Regra da potência')
    expect(mockFrom).toHaveBeenCalledWith('exercises')
  })

  it('envia o gabarito de exercícios já respondidos', async () => {
    const answered = { ...QUESTION, ...ANSWER_KEY, user_answer: 'a', answered_at: '2026-12-17T01:00:00Z' }
    queueResult({ data: [answered], error: null })

    const app = await buildApp()
    const res = await app.inject({ method: 'GET', url: '/api/exercises?plan_id=11111111-1111-4111-8111-111111111111' })

    expect(res.json()).toEqual({ exercises: [answered] })
  })

  it('retorna 400 quando plan_id não é informado', async () => {
    const app = await buildApp()
    const res = await app.inject({ method: 'GET', url: '/api/exercises' })

    expect(res.statusCode).toBe(400)
    expect(res.json().message).toContain('plan_id')
  })
})

describe('PATCH /api/exercises/:id/answer', () => {
  it('retorna 200 com o resultado da resposta salva', async () => {
    const result = { user_answer: 'b', correct: true, answer: 'b', explanation: 'Porque a derivada de x² é 2x.' }
    mockAnswerExercise.mockResolvedValueOnce(result)

    const app = await buildApp()
    const res = await app.inject({ method: 'PATCH', url: '/api/exercises/11111111-1111-4111-8111-111111111111/answer', payload: { answer: 'b' } })

    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual(result)
    expect(mockAnswerExercise).toHaveBeenCalledWith(TEST_USER_ID, '11111111-1111-4111-8111-111111111111', 'b')
  })

  it('retorna 400 quando answer está fora do enum a|b|c|d', async () => {
    const app = await buildApp()
    const res = await app.inject({ method: 'PATCH', url: '/api/exercises/11111111-1111-4111-8111-111111111111/answer', payload: { answer: 'z' } })

    expect(res.statusCode).toBe(400)
    expect(mockAnswerExercise).not.toHaveBeenCalled()
  })
})

// ── Validação de ids ──────────────────────────────────────────────────────────

describe('validação de ids dos exercícios', () => {
  it('GET retorna 400 sem consultar o banco quando plan_id não é um UUID', async () => {
    const app = await buildApp()
    const res = await app.inject({ method: 'GET', url: '/api/exercises?plan_id=nao-e-uuid' })

    expect(res.statusCode).toBe(400)
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it('PATCH answer retorna 400 sem consultar o banco quando o id não é um UUID', async () => {
    const app = await buildApp()
    const res = await app.inject({ method: 'PATCH', url: '/api/exercises/nao-e-uuid/answer', payload: { answer: 'a' } })

    expect(res.statusCode).toBe(400)
    expect(mockAnswerExercise).not.toHaveBeenCalled()
  })
})
