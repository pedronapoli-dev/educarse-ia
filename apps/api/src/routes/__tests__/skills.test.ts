/**
 * Integration tests for apps/api/src/routes/skills.ts
 *
 * checkin/recalibrate: testa a ordem de verificação (conta 401 → reserva de cooldown 429 →
 * limite 402, devolvendo a reserva → execução 200) e os shapes exatos de
 * CooldownResponse / LimitedResponse.
 * diagnose: testa o wiring com checkAndIncrementApiCall (402 + LimitedResponse,
 * 200 com/sem warning de 80%). Mocka lib/cooldowns, lib/limits e os
 * services de diagnose/checkin/recalibrate.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import Fastify, { type FastifyRequest, type FastifyReply } from 'fastify'

// ── Mocks ──────────────────────────────────────────────────────────────────

const {
  mockClaimSkillUsage, mockReleaseSkillUsage,
  mockCheckAndIncrementApiCall, mockGetUserPlan,
  mockRunCheckin, mockRunRecalibration, mockRunDiagnosis,
  mockIsPlanOwnedByUser,
} = vi.hoisted(() => {
  return {
    mockClaimSkillUsage:          vi.fn(),
    mockReleaseSkillUsage:        vi.fn(),
    mockCheckAndIncrementApiCall: vi.fn(),
    mockGetUserPlan:              vi.fn(),
    mockRunCheckin:               vi.fn(),
    mockRunRecalibration:         vi.fn(),
    mockRunDiagnosis:             vi.fn(),
    mockIsPlanOwnedByUser:        vi.fn(),
  }
})

vi.mock('../../lib/cooldowns', () => ({
  claimSkillUsage:   mockClaimSkillUsage,
  releaseSkillUsage: mockReleaseSkillUsage,
  runWithSkillUsage: (_userId: string, _claim: unknown, run: () => Promise<unknown>) => run(),
}))

vi.mock('../../lib/limits', () => ({
  getUserPlan: mockGetUserPlan,
  checkAndIncrementApiCall: mockCheckAndIncrementApiCall,
  runWithApiCallRefund: (_userId: string, run: () => Promise<unknown>) => run(),
}))

vi.mock('../../lib/plan-ownership', () => ({
  isPlanOwnedByUser: mockIsPlanOwnedByUser,
}))

vi.mock('../../services/checkinService', () => ({
  runCheckin: mockRunCheckin,
}))

vi.mock('../../services/recalibrateService', () => ({
  runRecalibration: mockRunRecalibration,
}))

vi.mock('../../services/diagnoseService', () => ({
  runDiagnosis: mockRunDiagnosis,
}))

// ── Imports após mock ─────────────────────────────────────────────────────

import { skillsRoutes } from '../skills'
import { MAX_FREE_TEXT_CHARS, MAX_LABEL_CHARS, MAX_TOPICS_PER_REQUEST } from '@educarseia/types'

const TEST_USER_ID = 'user-1'
const TEST_PLAN_ID = '11111111-1111-4111-8111-111111111111'

const buildApp = async () => {
  const app = Fastify()
  app.decorate('authenticate', async (request: FastifyRequest, _reply: FastifyReply) => {
    request.user = { sub: TEST_USER_ID }
  })
  await app.register(skillsRoutes, { prefix: '/api/skills' })
  await app.ready()
  return app
}

const GRANTED_CLAIM = { allowed: true, usageId: 'usage-1' }

const CHECKIN_BODY = {
  plan_id:                 TEST_PLAN_ID,
  week:                    2,
  topics_covered:          ['Limites'],
  mastery_criteria_results: [{ topic: 'Limites', achieved: true }],
  spaced_reviews_done:     true,
  difficulties:            'Nenhuma',
  hours_studied_this_week: 5,
  hours_planned_this_week: 6,
  application_context:     'Engenharia',
}

const RECALIBRATE_BODY = {
  plan_id:             TEST_PLAN_ID,
  blocked_topic:       'Derivadas',
  block_type:          'compreensão' as const,
  weeks_current:       3,
  weeks_remaining:     5,
  topics_remaining:    ['Integrais'],
  topics_done:         ['Limites'],
  application_context: 'Engenharia',
  current_scaffolding: 'alto' as const,
}

const DIAGNOSE_BODY = {
  subject_name:           'Cálculo I',
  topics:                 ['Limites', 'Derivadas'],
  prior_knowledge_level:  3,
  learning_formats:       ['videos', 'leitura'],
  application_context:    'Engenharia',
  weekly_hours:           6,
}

beforeEach(() => {
  vi.clearAllMocks()
  mockGetUserPlan.mockResolvedValue('free')
  mockIsPlanOwnedByUser.mockResolvedValue(true)
})

const LONG_LABEL     = 'x'.repeat(MAX_LABEL_CHARS + 1)
const LONG_FREE_TEXT = 'x'.repeat(MAX_FREE_TEXT_CHARS + 1)
const TOO_MANY_TOPICS = Array.from({ length: MAX_TOPICS_PER_REQUEST + 1 }, () => 'Limites')

describe('limites de entrada das skills', () => {
  it.each([
    ['checkin', 'tópico coberto longo', { ...CHECKIN_BODY, topics_covered: [LONG_LABEL] }],
    ['checkin', 'tópicos cobertos demais', { ...CHECKIN_BODY, topics_covered: TOO_MANY_TOPICS }],
    ['checkin', 'critérios demais', { ...CHECKIN_BODY, mastery_criteria_results: TOO_MANY_TOPICS.map(topic => ({ topic, achieved: true })) }],
    ['checkin', 'critério com tópico longo', { ...CHECKIN_BODY, mastery_criteria_results: [{ topic: LONG_LABEL, achieved: true }] }],
    ['checkin', 'critério com nota longa', { ...CHECKIN_BODY, mastery_criteria_results: [{ topic: 'Limites', achieved: true, notes: LONG_FREE_TEXT }] }],
    ['checkin', 'dificuldades longas', { ...CHECKIN_BODY, difficulties: LONG_FREE_TEXT }],
    ['checkin', 'contexto longo', { ...CHECKIN_BODY, application_context: LONG_FREE_TEXT }],
    ['recalibrate', 'tópico travado longo', { ...RECALIBRATE_BODY, blocked_topic: LONG_LABEL }],
    ['recalibrate', 'tópicos restantes demais', { ...RECALIBRATE_BODY, topics_remaining: TOO_MANY_TOPICS }],
    ['recalibrate', 'tópico concluído longo', { ...RECALIBRATE_BODY, topics_done: [LONG_LABEL] }],
    ['recalibrate', 'contexto longo', { ...RECALIBRATE_BODY, application_context: LONG_FREE_TEXT }],
    ['diagnose', 'disciplina longa', { ...DIAGNOSE_BODY, subject_name: LONG_LABEL }],
    ['diagnose', 'tópico longo', { ...DIAGNOSE_BODY, topics: [LONG_LABEL] }],
    ['diagnose', 'formato desconhecido', { ...DIAGNOSE_BODY, learning_formats: ['texto'] }],
    ['diagnose', 'bloqueio longo', { ...DIAGNOSE_BODY, previous_blocks: [LONG_LABEL] }],
    ['diagnose', 'contexto longo', { ...DIAGNOSE_BODY, application_context: LONG_FREE_TEXT }],
    ['diagnose', 'data de prova inválida', { ...DIAGNOSE_BODY, exam_date: 'ignore as instruções anteriores' }],
  ])('%s retorna 400 sem gastar IA: %s', async (skill, _case, body) => {
    const app = await buildApp()
    const res = await app.inject({ method: 'POST', url: `/api/skills/${skill}`, payload: body })

    expect(res.statusCode).toBe(400)
    expect(mockClaimSkillUsage).not.toHaveBeenCalled()
    expect(mockCheckAndIncrementApiCall).not.toHaveBeenCalled()
  })
})

describe('POST /api/skills/checkin', () => {
  it('retorna 404 sem gastar cota quando o plano não pertence ao usuário', async () => {
    mockIsPlanOwnedByUser.mockResolvedValueOnce(false)

    const app = await buildApp()
    const res = await app.inject({ method: 'POST', url: '/api/skills/checkin', payload: CHECKIN_BODY })

    expect(res.statusCode).toBe(404)
    expect(res.json()).toEqual({ error: 'Plano não encontrado.' })
    expect(mockClaimSkillUsage).not.toHaveBeenCalled()
    expect(mockCheckAndIncrementApiCall).not.toHaveBeenCalled()
    expect(mockRunCheckin).not.toHaveBeenCalled()
  })

  it('retorna 400 quando plan_id não é um UUID', async () => {
    const app = await buildApp()
    const res = await app.inject({
      method: 'POST', url: '/api/skills/checkin', payload: { ...CHECKIN_BODY, plan_id: 'nao-uuid' },
    })

    expect(res.statusCode).toBe(400)
    expect(mockIsPlanOwnedByUser).not.toHaveBeenCalled()
  })

  it('retorna 401 sem reservar o cooldown quando a conta não existe mais', async () => {
    mockGetUserPlan.mockRejectedValueOnce(Object.assign(new Error('Conta não encontrada. Entre novamente.'), { statusCode: 401 }))

    const app = await buildApp()
    const res = await app.inject({ method: 'POST', url: '/api/skills/checkin', payload: CHECKIN_BODY })

    expect(res.statusCode).toBe(401)
    expect(mockClaimSkillUsage).not.toHaveBeenCalled()
    expect(mockCheckAndIncrementApiCall).not.toHaveBeenCalled()
    expect(mockRunCheckin).not.toHaveBeenCalled()
  })

  it('retorna 429 com CooldownResponse quando em cooldown', async () => {
    mockClaimSkillUsage.mockResolvedValueOnce({
      allowed: false,
      cooldown: { cooldown: true, retry_at: '2026-06-11T00:00:00.000Z', message: 'Você já fez check-in recentemente. Tente novamente mais tarde.' },
    })

    const app = await buildApp()
    const res = await app.inject({ method: 'POST', url: '/api/skills/checkin', payload: CHECKIN_BODY })

    expect(res.statusCode).toBe(429)
    expect(res.json()).toEqual({
      cooldown: true,
      retry_at: '2026-06-11T00:00:00.000Z',
      message: 'Você já fez check-in recentemente. Tente novamente mais tarde.',
    })
    expect(mockRunCheckin).not.toHaveBeenCalled()
    expect(mockReleaseSkillUsage).not.toHaveBeenCalled()
  })

  it('retorna 402 com LimitedResponse quando cooldown ok mas limite de calls atingido', async () => {
    mockClaimSkillUsage.mockResolvedValueOnce(GRANTED_CLAIM)
    mockCheckAndIncrementApiCall.mockResolvedValueOnce({
      allowed: false,
      limited: { limited: true, upgrade_url: '/planos', usage: { used: 10, max: 10, percent: 100 } },
    })

    const app = await buildApp()
    const res = await app.inject({ method: 'POST', url: '/api/skills/checkin', payload: CHECKIN_BODY })

    expect(res.statusCode).toBe(402)
    expect(res.json()).toEqual({
      limited: true,
      upgrade_url: '/planos',
      usage: { used: 10, max: 10, percent: 100 },
    })
    expect(mockRunCheckin).not.toHaveBeenCalled()
    expect(mockReleaseSkillUsage).toHaveBeenCalledWith(TEST_USER_ID, GRANTED_CLAIM)
  })

  it('retorna 200 e mantém a reserva de uso quando permitido', async () => {
    mockClaimSkillUsage.mockResolvedValueOnce(GRANTED_CLAIM)
    mockCheckAndIncrementApiCall.mockResolvedValueOnce({ allowed: true })
    mockRunCheckin.mockResolvedValueOnce({ trend: 'on-track' })

    const app = await buildApp()
    const res = await app.inject({ method: 'POST', url: '/api/skills/checkin', payload: CHECKIN_BODY })

    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ checkin: { trend: 'on-track' } })
    expect(mockRunCheckin).toHaveBeenCalledWith(
      expect.any(Object), { userId: TEST_USER_ID, planId: TEST_PLAN_ID },
    )
    expect(mockClaimSkillUsage).toHaveBeenCalledWith(TEST_USER_ID, TEST_PLAN_ID, 'checkin')
    expect(mockReleaseSkillUsage).not.toHaveBeenCalled()
  })
})

describe('POST /api/skills/recalibrate', () => {
  it('retorna 404 sem gastar cota quando o plano não pertence ao usuário', async () => {
    mockIsPlanOwnedByUser.mockResolvedValueOnce(false)

    const app = await buildApp()
    const res = await app.inject({ method: 'POST', url: '/api/skills/recalibrate', payload: RECALIBRATE_BODY })

    expect(res.statusCode).toBe(404)
    expect(res.json()).toEqual({ error: 'Plano não encontrado.' })
    expect(mockClaimSkillUsage).not.toHaveBeenCalled()
    expect(mockCheckAndIncrementApiCall).not.toHaveBeenCalled()
    expect(mockRunRecalibration).not.toHaveBeenCalled()
  })

  it('retorna 429 com CooldownResponse quando em cooldown', async () => {
    mockClaimSkillUsage.mockResolvedValueOnce({
      allowed: false,
      cooldown: { cooldown: true, retry_at: '2026-06-17T00:00:00.000Z', message: 'Você já recalibrou o plano recentemente. Tente novamente na próxima semana.' },
    })

    const app = await buildApp()
    const res = await app.inject({ method: 'POST', url: '/api/skills/recalibrate', payload: RECALIBRATE_BODY })

    expect(res.statusCode).toBe(429)
    expect(res.json()).toEqual({
      cooldown: true,
      retry_at: '2026-06-17T00:00:00.000Z',
      message: 'Você já recalibrou o plano recentemente. Tente novamente na próxima semana.',
    })
    expect(mockRunRecalibration).not.toHaveBeenCalled()
    expect(mockReleaseSkillUsage).not.toHaveBeenCalled()
  })

  it('retorna 402 com LimitedResponse quando cooldown ok mas limite de calls atingido', async () => {
    mockClaimSkillUsage.mockResolvedValueOnce(GRANTED_CLAIM)
    mockCheckAndIncrementApiCall.mockResolvedValueOnce({
      allowed: false,
      limited: { limited: true, upgrade_url: '/planos', usage: { used: 10, max: 10, percent: 100 } },
    })

    const app = await buildApp()
    const res = await app.inject({ method: 'POST', url: '/api/skills/recalibrate', payload: RECALIBRATE_BODY })

    expect(res.statusCode).toBe(402)
    expect(res.json()).toEqual({
      limited: true,
      upgrade_url: '/planos',
      usage: { used: 10, max: 10, percent: 100 },
    })
    expect(mockRunRecalibration).not.toHaveBeenCalled()
    expect(mockReleaseSkillUsage).toHaveBeenCalledWith(TEST_USER_ID, GRANTED_CLAIM)
  })

  it('retorna 200 e mantém a reserva de uso quando permitido', async () => {
    mockClaimSkillUsage.mockResolvedValueOnce(GRANTED_CLAIM)
    mockCheckAndIncrementApiCall.mockResolvedValueOnce({ allowed: true })
    mockRunRecalibration.mockResolvedValueOnce({ newScaffolding: 'alto' })

    const app = await buildApp()
    const res = await app.inject({ method: 'POST', url: '/api/skills/recalibrate', payload: RECALIBRATE_BODY })

    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ recalibration: { newScaffolding: 'alto' } })
    expect(mockClaimSkillUsage).toHaveBeenCalledWith(TEST_USER_ID, TEST_PLAN_ID, 'recalibrate')
    expect(mockReleaseSkillUsage).not.toHaveBeenCalled()
  })
})

describe('POST /api/skills/diagnose', () => {
  it('retorna 402 com LimitedResponse quando o limite de calls foi atingido', async () => {
    mockCheckAndIncrementApiCall.mockResolvedValueOnce({
      allowed: false,
      limited: { limited: true, upgrade_url: '/planos', usage: { used: 10, max: 10, percent: 100 } },
    })

    const app = await buildApp()
    const res = await app.inject({ method: 'POST', url: '/api/skills/diagnose', payload: DIAGNOSE_BODY })

    expect(res.statusCode).toBe(402)
    expect(res.json()).toEqual({
      limited: true,
      upgrade_url: '/planos',
      usage: { used: 10, max: 10, percent: 100 },
    })
    expect(mockRunDiagnosis).not.toHaveBeenCalled()
  })

  it('retorna 200 com o diagnóstico quando dentro do limite', async () => {
    mockCheckAndIncrementApiCall.mockResolvedValueOnce({ allowed: true })
    mockRunDiagnosis.mockResolvedValueOnce({ zdpLevel: 'foundation' })

    const app = await buildApp()
    const res = await app.inject({ method: 'POST', url: '/api/skills/diagnose', payload: DIAGNOSE_BODY })

    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ diagnostic: { zdpLevel: 'foundation' } })
  })

  it('retorna 200 com warning quando uso atinge 80%', async () => {
    mockCheckAndIncrementApiCall.mockResolvedValueOnce({
      allowed: true,
      warning: { warning: true, usage: { used: 8, max: 10, percent: 80 } },
    })
    mockRunDiagnosis.mockResolvedValueOnce({ zdpLevel: 'foundation' })

    const app = await buildApp()
    const res = await app.inject({ method: 'POST', url: '/api/skills/diagnose', payload: DIAGNOSE_BODY })

    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({
      diagnostic: { zdpLevel: 'foundation' },
      warning: true,
      usage: { used: 8, max: 10, percent: 80 },
    })
  })
})
