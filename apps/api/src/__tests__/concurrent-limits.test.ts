/**
 * Limites que valem por aluno mesmo quando as requisições chegam juntas:
 * quantidade de planos e cooldown de check-in/recalibração.
 *
 * Banco, rotas e services reais. Só o SDK da Anthropic é falso, e responde com
 * atraso para que todas as requisições passem pela verificação antes de qualquer
 * gravação, como acontece com cliques repetidos ou scripts.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { FastifyInstance } from 'fastify'

const { mockCreateMessage } = vi.hoisted(() => ({ mockCreateMessage: vi.fn() }))

vi.mock('@anthropic-ai/sdk', () => ({
  default: class {
    // Only the streaming path exists: a non-streaming create() call fails the test.
    messages = { stream: (params: unknown) => ({ finalMessage: () => mockCreateMessage(params) }) }
  },
}))

import { PLAN_LIMITS } from '@educarseia/types'
import { plansRoutes } from '../routes/plans'
import { skillsRoutes } from '../routes/skills'
import { createTestUser, deleteTestUser, getAdmin } from './helpers/fixtures'
import { buildTestApp } from './helpers/setup'

const FREE_MAX_PLANS = PLAN_LIMITS.free.maxPlans!
const CONCURRENT_REQUESTS = 5
const AI_DELAY_MS = 200
const HOUR_MS = 60 * 60 * 1000

const aiMessage = (text: string) => ({
  stop_reason: 'end_turn',
  content: [{ type: 'text', text }],
  usage: { input_tokens: 100, output_tokens: 100 },
})

const AI_PLAN = aiMessage(JSON.stringify({ title: 'Plano', total_weeks: 1, schedule: [{ week: 1, focus: 'Limites', days: [
  { day: 1, topic: 'Limites', duration_minutes: 60, type: 'teoria', priority: 'alta', completed: false },
] }] }))
const AI_CHECKIN = aiMessage(JSON.stringify({ week: 1, mastery_achieved: true, feedback: 'ok' }))
const AI_RECALIBRATION = aiMessage(JSON.stringify({ diagnosis: 'ok', adjustments: [] }))

const respondSlowly = (message: ReturnType<typeof aiMessage>) =>
  mockCreateMessage.mockImplementation(() => new Promise(resolve => setTimeout(() => resolve(message), AI_DELAY_MS)))

const CHECKIN_BODY = {
  week: 1,
  topics_covered: ['Limites'],
  mastery_criteria_results: [],
  spaced_reviews_done: true,
  difficulties: 'Nenhuma',
  hours_studied_this_week: 8,
  hours_planned_this_week: 10,
  application_context: 'Prova de cálculo',
}

const RECALIBRATE_BODY = {
  blocked_topic: 'Limites',
  block_type: 'compreensão',
  weeks_current: 1,
  weeks_remaining: 3,
  topics_remaining: ['Derivadas'],
  topics_done: ['Limites'],
  application_context: 'Prova de cálculo',
  current_scaffolding: 'medio',
}

describe('limites com requisições simultâneas', () => {
  const admin = getAdmin()
  let app: FastifyInstance
  let userId: string

  beforeEach(async () => {
    mockCreateMessage.mockReset()
    userId = await createTestUser()
    app = await buildTestApp(userId, async (fastify) => {
      await fastify.register(plansRoutes, { prefix: '/api/plans' })
      await fastify.register(skillsRoutes, { prefix: '/api/skills' })
    })
  })

  afterEach(async () => {
    await app?.close()
    if (userId) await deleteTestUser(userId)
  })

  const createSubject = async (): Promise<string> => {
    const { data, error } = await admin
      .from('subjects').insert({ user_id: userId, name: 'Cálculo I', topics: ['Limites'] }).select('id').single()
    if (error) throw new Error(`Falha ao criar ementa: ${error.message}`)
    return data.id as string
  }

  const countRows = async (table: 'plans' | 'skill_usage_log') => {
    const { count, error } = await admin.from(table).select('id', { count: 'exact', head: true }).eq('user_id', userId)
    if (error) throw new Error(`Falha ao contar ${table}: ${error.message}`)
    return count ?? 0
  }

  const postMany = (url: string, payload: () => Promise<Record<string, unknown>> | Record<string, unknown>) =>
    Promise.all(Array.from({ length: CONCURRENT_REQUESTS }, async () =>
      app.inject({ method: 'POST', url, payload: await payload() })))

  describe('quantidade de planos', () => {
    it('cria no máximo o limite do plano gratuito', async () => {
      respondSlowly(AI_PLAN)

      const responses = await postMany('/api/plans', async () => ({
        subject_id: await createSubject(), hours_per_day: 2, days_per_week: 5,
      }))

      const statuses = responses.map(response => response.statusCode)
      expect(statuses.filter(status => status === 201)).toHaveLength(FREE_MAX_PLANS)
      expect(statuses.filter(status => status === 402)).toHaveLength(CONCURRENT_REQUESTS - FREE_MAX_PLANS)
      expect(await countRows('plans')).toBe(FREE_MAX_PLANS)
    })

    it('explica o limite com o mesmo formato da verificação inicial', async () => {
      respondSlowly(AI_PLAN)

      const responses = await postMany('/api/plans', async () => ({
        subject_id: await createSubject(), hours_per_day: 2, days_per_week: 5,
      }))

      const limited = responses.filter(response => response.statusCode === 402)
      for (const response of limited) {
        expect(response.json()).toEqual({
          limited: true,
          upgrade_url: '/planos',
          usage: { used: FREE_MAX_PLANS, max: FREE_MAX_PLANS, percent: 100 },
        })
      }
    })
  })

  describe('cooldown de habilidades', () => {
    it('roda um único check-in', async () => {
      respondSlowly(AI_CHECKIN)

      const responses = await postMany('/api/skills/checkin', () => CHECKIN_BODY)

      const statuses = responses.map(response => response.statusCode)
      expect(statuses.filter(status => status === 200)).toHaveLength(1)
      expect(statuses.filter(status => status === 429)).toHaveLength(CONCURRENT_REQUESTS - 1)
      expect(mockCreateMessage).toHaveBeenCalledTimes(1)
      expect(await countRows('skill_usage_log')).toBe(1)
    })

    it('roda uma única recalibração', async () => {
      respondSlowly(AI_RECALIBRATION)

      const responses = await postMany('/api/skills/recalibrate', () => RECALIBRATE_BODY)

      expect(responses.filter(response => response.statusCode === 200)).toHaveLength(1)
      expect(mockCreateMessage).toHaveBeenCalledTimes(1)
    })

    it('libera o cooldown quando o check-in falha', async () => {
      mockCreateMessage.mockRejectedValueOnce(new Error('Anthropic indisponível'))

      const failed = await app.inject({ method: 'POST', url: '/api/skills/checkin', payload: CHECKIN_BODY })
      expect(failed.statusCode).toBe(500)
      expect(await countRows('skill_usage_log')).toBe(0)

      mockCreateMessage.mockResolvedValueOnce(AI_CHECKIN)
      const retried = await app.inject({ method: 'POST', url: '/api/skills/checkin', payload: CHECKIN_BODY })
      expect(retried.statusCode).toBe(200)
    })

    it('libera o cooldown quando a cota mensal acabou', async () => {
      const { error } = await admin.from('users').update({
        api_calls_this_month: PLAN_LIMITS.free.maxApiCallsPerMonth,
        api_calls_reset_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      }).eq('id', userId)
      if (error) throw new Error(`Falha ao esgotar cota: ${error.message}`)

      const response = await app.inject({ method: 'POST', url: '/api/skills/checkin', payload: CHECKIN_BODY })

      expect(response.statusCode).toBe(402)
      expect(await countRows('skill_usage_log')).toBe(0)
    })

    const seedUsage = async (skillType: 'checkin' | 'recalibrate', hoursAgo: number) => {
      const { error } = await admin.from('skill_usage_log').insert({
        user_id: userId, plan_id: null, skill_type: skillType,
        created_at: new Date(Date.now() - hoursAgo * HOUR_MS).toISOString(),
      })
      if (error) throw new Error(`Falha ao registrar uso: ${error.message}`)
    }

    it('libera um novo check-in depois de 24h', async () => {
      await seedUsage('checkin', 25)
      mockCreateMessage.mockResolvedValueOnce(AI_CHECKIN)

      const response = await app.inject({ method: 'POST', url: '/api/skills/checkin', payload: CHECKIN_BODY })

      expect(response.statusCode).toBe(200)
    })

    it('bloqueia recalibração antes de uma semana e diz quando tentar', async () => {
      await seedUsage('recalibrate', 24)

      const response = await app.inject({ method: 'POST', url: '/api/skills/recalibrate', payload: RECALIBRATE_BODY })

      expect(response.statusCode).toBe(429)
      const retryInHours = (new Date(response.json().retry_at).getTime() - Date.now()) / HOUR_MS
      expect(retryInHours).toBeGreaterThan(143)
      expect(retryInHours).toBeLessThanOrEqual(144)
      expect(mockCreateMessage).not.toHaveBeenCalled()
    })

    it('não mistura o cooldown de um plano com o de outro escopo', async () => {
      await seedUsage('checkin', 1)
      const subjectId = await createSubject()
      const { data: plan, error } = await admin.from('plans').insert({
        user_id: userId, subject_id: subjectId, title: 'Plano', hours_per_day: 2, days_per_week: 5, total_weeks: 1,
      }).select('id').single()
      if (error) throw new Error(`Falha ao criar plano: ${error.message}`)
      mockCreateMessage.mockResolvedValueOnce(AI_CHECKIN)

      const response = await app.inject({
        method: 'POST', url: '/api/skills/checkin', payload: { ...CHECKIN_BODY, plan_id: plan.id },
      })

      expect(response.statusCode).not.toBe(429)
    })

    it('mantém o cooldown depois de um check-in concluído', async () => {
      mockCreateMessage.mockResolvedValue(AI_CHECKIN)

      await app.inject({ method: 'POST', url: '/api/skills/checkin', payload: CHECKIN_BODY })
      const second = await app.inject({ method: 'POST', url: '/api/skills/checkin', payload: CHECKIN_BODY })

      expect(second.statusCode).toBe(429)
      expect(second.json()).toMatchObject({ cooldown: true, message: expect.any(String), retry_at: expect.any(String) })
    })
  })
})
