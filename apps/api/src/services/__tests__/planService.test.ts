/**
 * Unit tests for apps/api/src/services/planService.ts
 *
 * generateAndSavePlan: mocks supabase (subjects lookup + create_plan_within_limit rpc),
 * generate(), calculateReviewSchedule, and searchYoutubeEducation. Tests cover
 * subject-not-found, successful plan creation, SM-2 and YouTube enrichments,
 * invalid or malformed model output (502, nothing saved), schedule normalization (1-based indices), DB error and
 * the plan limit reached at write time.
 * completeSession: mocks the complete_study_session rpc. Tests cover the call
 * contract, the outcomes it passes on and DB errors. Schedule, progress and
 * idempotency are covered against the real database in session-completion.test.ts.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { baseSubject, basePlan } from '../../__tests__/helpers'

// ── Mocks ─────────────────────────────────────────────────────────────────────

const {
  mockGenerate, mockFrom, mockRpc, mockCreatePlan, mockChain,
  mockCalculateReviewSchedule, mockSearchYoutube,
} = vi.hoisted(() => {
  const mockGenerate = vi.fn()
  const chain: Record<string, unknown> = {}
  for (const m of ['select', 'insert', 'update', 'delete', 'eq', 'order', 'gte', 'is', 'limit', 'filter']) {
    chain[m] = vi.fn(() => chain)
  }
  chain.single = vi.fn()
  chain.maybeSingle = vi.fn()
  chain.then = vi.fn()
  const mockFrom = vi.fn(() => chain)
  const mockCreatePlan = vi.fn()
  const mockRpc  = vi.fn((_name: string, _params?: unknown): unknown => ({ maybeSingle: mockCreatePlan }))
  return {
    mockGenerate,
    mockFrom,
    mockRpc,
    mockCreatePlan,
    mockChain: chain,
    mockCalculateReviewSchedule: vi.fn(),
    mockSearchYoutube:           vi.fn(),
  }
})

vi.mock('../../lib/anthropic', () => ({
  generate: mockGenerate,
}))

vi.mock('../../lib/supabase', () => ({
  supabase: { from: mockFrom, rpc: mockRpc },
}))

vi.mock('../../lib/mcp/spacedRepTools', () => ({
  calculateReviewSchedule: mockCalculateReviewSchedule,
}))

vi.mock('../../lib/mcp/resourceTools', () => ({
  searchYoutubeEducation: mockSearchYoutube,
}))

// ── Imports após mock ─────────────────────────────────────────────────────────

import { generateAndSavePlan, completeSession } from '../planService'
import { PlanLimitReachedError } from '../../lib/limits'

// ── Fixtures ──────────────────────────────────────────────────────────────────

const basePlanInput = {
  userId:      'u1',
  subjectId:   'sub-1',
  maxPlans:    2,
  hoursPerDay: 2,
  daysPerWeek: 5,
}

const generatedPlan = {
  title:       'Plano de Cálculo I',
  total_weeks: 4,
  schedule:    [
    { week: 5, focus: 'Limites', days: [{ day: 10, topic: 'Limites', duration_minutes: 60, type: 'teoria', priority: 'alta', completed: false }] },
  ],
}

beforeEach(() => {
  vi.clearAllMocks()
  mockCalculateReviewSchedule.mockReturnValue([])
  mockSearchYoutube.mockResolvedValue([])
})

// ── generateAndSavePlan ───────────────────────────────────────────────────────

describe('generateAndSavePlan', () => {
  it('lança erro quando a ementa não é encontrada no banco', async () => {
    // given
    mockChain.single = vi.fn(() => Promise.resolve({ data: null, error: null }))
    // when / then
    await expect(generateAndSavePlan(basePlanInput)).rejects.toThrow('Ementa não encontrada')
    expect(mockGenerate).not.toHaveBeenCalled()
  })

  it('gera e salva o plano com sucesso retornando o registro inserido', async () => {
    // given: single() = subject lookup, rpc = plan insert
    mockChain.single = vi.fn().mockResolvedValueOnce({ data: baseSubject, error: null })
    mockCreatePlan.mockResolvedValueOnce({ data: basePlan, error: null })
    mockGenerate.mockResolvedValueOnce(JSON.stringify(generatedPlan))
    // when
    const result = await generateAndSavePlan(basePlanInput)
    // then
    expect(mockFrom).toHaveBeenCalledWith('subjects')
    expect(mockGenerate).toHaveBeenCalledTimes(1)
    expect(mockRpc).toHaveBeenCalledWith('create_plan_within_limit', expect.objectContaining({
      p_user_id: 'u1', p_limit: 2, p_subject_id: 'sub-1', p_title: 'Plano de Cálculo I',
    }))
    expect(result).toEqual(basePlan)
  })

  it('normaliza indices week e day para base-1 independentemente do que a IA retornar', async () => {
    // given: schedule with week=5 and day=10 (should become week=1, day=1)
    mockChain.single = vi.fn().mockResolvedValueOnce({ data: baseSubject, error: null })
    mockCreatePlan.mockResolvedValueOnce({ data: basePlan, error: null })
    mockGenerate.mockResolvedValueOnce(JSON.stringify(generatedPlan))
    // when
    await generateAndSavePlan(basePlanInput)
    // then: indices normalized (week=5 → week=1, day=10 → day=1)
    expect(mockRpc).toHaveBeenCalledWith(
      'create_plan_within_limit',
      expect.objectContaining({
        p_schedule: expect.arrayContaining([
          expect.objectContaining({ week: 1, days: expect.arrayContaining([expect.objectContaining({ day: 1 })]) })
        ])
      })
    )
  })

  it('injeta contexto SM-2 no prompt quando enableSm2 é true', async () => {
    // given
    process.env.YOUTUBE_API_KEY = ''
    mockCalculateReviewSchedule.mockReturnValue([
      { topic: 'Limites', study_date: '2026-01-01', review_dates: ['+1d', '+3d'], ease_factor: 2.5 },
    ])
    mockChain.single = vi.fn().mockResolvedValueOnce({ data: baseSubject, error: null })
    mockCreatePlan.mockResolvedValueOnce({ data: basePlan, error: null })
    mockGenerate.mockResolvedValueOnce(JSON.stringify(generatedPlan))
    // when
    await generateAndSavePlan({ ...basePlanInput, enableSm2: true })
    // then
    expect(mockCalculateReviewSchedule).toHaveBeenCalled()
    const [, userPrompt] = mockGenerate.mock.calls[0]
    expect(userPrompt).toContain('SM-2')
  })

  it('mostra os bloqueios anteriores do aluno no prompt da geração', async () => {
    // given
    process.env.YOUTUBE_API_KEY = ''
    mockChain.single = vi.fn().mockResolvedValueOnce({ data: baseSubject, error: null })
    mockCreatePlan.mockResolvedValueOnce({ data: basePlan, error: null })
    mockGenerate.mockResolvedValueOnce(JSON.stringify(generatedPlan))
    // when
    await generateAndSavePlan({ ...basePlanInput, previousBlocks: ['Limites laterais', 'Regra da cadeia'] })
    // then
    const [, userPrompt] = mockGenerate.mock.calls[0]
    expect(userPrompt).toContain('Bloqueios anteriores: Limites laterais; Regra da cadeia')
  })

  it('injeta contexto YouTube no prompt quando enableYoutube é true e API key está presente', async () => {
    // given
    process.env.YOUTUBE_API_KEY = 'test-key'
    mockSearchYoutube.mockResolvedValueOnce([
      { title: 'Cálculo para Engenharia', url: 'https://yt.be/abc', channel: 'Canal Exatas' },
    ])
    mockChain.single = vi.fn().mockResolvedValueOnce({ data: baseSubject, error: null })
    mockCreatePlan.mockResolvedValueOnce({ data: basePlan, error: null })
    mockGenerate.mockResolvedValueOnce(JSON.stringify(generatedPlan))
    // when
    await generateAndSavePlan({ ...basePlanInput, enableYoutube: true })
    // then
    expect(mockSearchYoutube).toHaveBeenCalled()
    const [, userPrompt] = mockGenerate.mock.calls[0]
    expect(userPrompt).toContain('Cálculo para Engenharia')
  })

  it('lança AiResponseError 502 sem gravar nada quando a IA retorna JSON inválido', async () => {
    // given
    mockChain.single = vi.fn().mockResolvedValueOnce({ data: baseSubject, error: null })
    mockGenerate.mockResolvedValueOnce('isto não é json')
    // when / then
    await expect(generateAndSavePlan(basePlanInput))
      .rejects.toMatchObject({ name: 'AiResponseError', statusCode: 502, failure: 'invalid' })
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it.each([
    ['sem schedule',          { title: 'Plano', total_weeks: 1 }],
    ['com semana sem days',   { ...generatedPlan, schedule: [{ week: 1, focus: 'Limites' }] }],
    ['com sessão sem tópico', { ...generatedPlan, schedule: [{ week: 1, focus: 'Limites', days: [{ day: 1, duration_minutes: 60, type: 'teoria', priority: 'alta' }] }] }],
  ])('lança AiResponseError 502 sem gravar nada quando o plano da IA vem %s', async (_label, malformedPlan) => {
    // given
    mockChain.single = vi.fn().mockResolvedValueOnce({ data: baseSubject, error: null })
    mockGenerate.mockResolvedValueOnce(JSON.stringify(malformedPlan))
    // when / then
    await expect(generateAndSavePlan(basePlanInput))
      .rejects.toMatchObject({ name: 'AiResponseError', statusCode: 502, failure: 'invalid' })
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('grava total_weeks igual ao número de semanas do cronograma', async () => {
    // given: a IA diz 4 semanas mas devolve 1
    mockChain.single = vi.fn().mockResolvedValueOnce({ data: baseSubject, error: null })
    mockCreatePlan.mockResolvedValueOnce({ data: basePlan, error: null })
    mockGenerate.mockResolvedValueOnce(JSON.stringify(generatedPlan))
    // when
    await generateAndSavePlan(basePlanInput)
    // then
    expect(mockRpc).toHaveBeenCalledWith('create_plan_within_limit', expect.objectContaining({ p_total_weeks: 1 }))
  })

  it('lança erro quando o insert do plano no banco falha', async () => {
    // given
    const dbError = { message: 'DB constraint violation' }
    mockChain.single = vi.fn().mockResolvedValueOnce({ data: baseSubject, error: null })
    mockCreatePlan.mockResolvedValueOnce({ data: null, error: dbError })
    mockGenerate.mockResolvedValueOnce(JSON.stringify(generatedPlan))
    // when / then
    await expect(generateAndSavePlan(basePlanInput)).rejects.toMatchObject(dbError)
  })

  it('lança PlanLimitReachedError quando o banco recusa por falta de vaga', async () => {
    // given: outra requisição ocupou a última vaga depois da verificação inicial
    mockChain.single = vi.fn().mockResolvedValueOnce({ data: baseSubject, error: null })
    mockCreatePlan.mockResolvedValueOnce({ data: null, error: null })
    mockGenerate.mockResolvedValueOnce(JSON.stringify(generatedPlan))
    // when / then
    await expect(generateAndSavePlan(basePlanInput)).rejects.toBeInstanceOf(PlanLimitReachedError)
  })
})

// ── completeSession ───────────────────────────────────────────────────────────

describe('completeSession', () => {
  it('conclui o dia numa única chamada atômica no banco, escopada pelo usuário', async () => {
    // given
    mockRpc.mockReturnValueOnce(Promise.resolve({ data: 'completed', error: null }))
    // when
    const outcome = await completeSession('u1', 'plan-1', 1, 2, 45)
    // then
    expect(outcome).toBe('completed')
    expect(mockRpc).toHaveBeenCalledWith('complete_study_session', {
      p_user_id: 'u1', p_plan_id: 'plan-1', p_week: 1, p_day: 2, p_duration_actual: 45,
    })
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it('envia duração nula quando o aluno não informou', async () => {
    mockRpc.mockReturnValueOnce(Promise.resolve({ data: 'completed', error: null }))

    await completeSession('u1', 'plan-1', 1, 2)

    expect(mockRpc).toHaveBeenCalledWith('complete_study_session', expect.objectContaining({ p_duration_actual: null }))
  })

  it.each(['plan_not_found', 'session_not_found'] as const)('repassa o resultado %s', async (outcome) => {
    mockRpc.mockReturnValueOnce(Promise.resolve({ data: outcome, error: null }))

    await expect(completeSession('u1', 'plan-1', 9, 9)).resolves.toBe(outcome)
  })

  it('lança o erro do banco em vez de responder sucesso', async () => {
    const dbError = { message: 'connection reset', code: '08006' }
    mockRpc.mockReturnValueOnce(Promise.resolve({ data: null, error: dbError }))

    await expect(completeSession('u1', 'plan-1', 1, 1)).rejects.toBe(dbError)
  })

  it('lança erro quando o banco responde algo fora do contrato', async () => {
    mockRpc.mockReturnValueOnce(Promise.resolve({ data: 'talvez', error: null }))

    await expect(completeSession('u1', 'plan-1', 1, 1)).rejects.toThrow('talvez')
  })
})
