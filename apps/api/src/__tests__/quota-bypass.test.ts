/**
 * Ataques à cota mensal de IA, com banco, rotas e services reais.
 *
 * Só o SDK da Anthropic é falso: cada chamada a mockCreateMessage é dinheiro gasto.
 * As asserções comparam esse gasto com o contador do usuário no banco.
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
import { AccountNotFoundError, checkAndIncrementApiCall, refundApiCall } from '../lib/limits'
import { plansRoutes } from '../routes/plans'
import { subjectsRoutes } from '../routes/subjects'
import { skillsRoutes } from '../routes/skills'
import { createTestUser, deleteTestUser, getAdmin, signInAsTestUser } from './helpers/fixtures'
import { buildTestApp } from './helpers/setup'

const FREE_LIMIT = PLAN_LIMITS.free.maxApiCallsPerMonth!
const HOUR_MS = 60 * 60 * 1000

const aiMessage = (text: string) => ({
  stop_reason: 'end_turn',
  content: [{ type: 'text', text }],
  usage: { input_tokens: 100, output_tokens: 100 },
})

const AI_SUBJECT = aiMessage(JSON.stringify({ name: 'Cálculo I', topics: ['Limites'], bibliography: [], prerequisites: [] }))
const AI_PLAN = aiMessage(JSON.stringify({ title: 'Plano', total_weeks: 1, schedule: [{ week: 1, focus: 'Limites', days: [
  { day: 1, topic: 'Limites', duration_minutes: 60, type: 'teoria', priority: 'alta', completed: false },
] }] }))

const SUBJECT_TEXT = 'DISCIPLINA\nCálculo I\nEMENTA\nLimites, derivadas e integrais de funções reais.'

describe('cota mensal de IA', () => {
  const admin = getAdmin()
  let app: FastifyInstance
  let userId: string

  beforeEach(async () => {
    mockCreateMessage.mockReset()
    userId = await createTestUser()
    app = await buildTestApp(userId, async (fastify) => {
      await fastify.register(subjectsRoutes, { prefix: '/api/subjects' })
      await fastify.register(plansRoutes, { prefix: '/api/plans' })
      await fastify.register(skillsRoutes, { prefix: '/api/skills' })
    })
  })

  afterEach(async () => {
    await app?.close()
    if (userId) await deleteTestUser(userId)
  })

  const readUsage = async () => {
    const { data, error } = await admin
      .from('users').select('api_calls_this_month, api_calls_reset_at').eq('id', userId).single()
    if (error) throw new Error(`Falha ao ler uso: ${error.message}`)
    return data as { api_calls_this_month: number; api_calls_reset_at: string | null }
  }

  const readCalls = async () => (await readUsage()).api_calls_this_month

  const countPlans = async (): Promise<number> => {
    const { count, error } = await admin.from('plans').select('id', { count: 'exact', head: true }).eq('user_id', userId)
    if (error) throw new Error(`Falha ao contar planos: ${error.message}`)
    return count ?? 0
  }

  const seedUsage = async (calls: number, resetAt: string | null = new Date(Date.now() + 24 * HOUR_MS).toISOString()) => {
    const { error } = await admin
      .from('users').update({ api_calls_this_month: calls, api_calls_reset_at: resetAt }).eq('id', userId)
    if (error) throw new Error(`Falha ao definir uso: ${error.message}`)
  }

  const createSubject = async (): Promise<string> => {
    const { data, error } = await admin
      .from('subjects').insert({ user_id: userId, name: 'Cálculo I', topics: ['Limites'] }).select('id').single()
    if (error) throw new Error(`Falha ao criar ementa: ${error.message}`)
    return data.id as string
  }

  const postPlan = async (overrides: Record<string, unknown> = {}) => app.inject({
    method: 'POST', url: '/api/plans',
    payload: { subject_id: await createSubject(), hours_per_day: 2, days_per_week: 5, ...overrides },
  })

  describe('requisições simultâneas', () => {
    it('libera exatamente o limite, por mais que cheguem juntas', async () => {
      const results = await Promise.all(
        Array.from({ length: FREE_LIMIT * 3 }, () => checkAndIncrementApiCall(userId, 'free')),
      )

      expect(results.filter(result => result.allowed)).toHaveLength(FREE_LIMIT)
      expect(await readCalls()).toBe(FREE_LIMIT)
    })

    it('não perde nem inventa estornos', async () => {
      await seedUsage(8)

      await Promise.all(Array.from({ length: 5 }, () => refundApiCall(userId)))

      expect(await readCalls()).toBe(3)
    })
  })

  describe('leitura de ementas', () => {
    it('cobra uma chamada por ementa analisada', async () => {
      mockCreateMessage.mockResolvedValueOnce(AI_SUBJECT)

      const response = await app.inject({ method: 'POST', url: '/api/subjects/text', payload: { text: SUBJECT_TEXT } })

      expect(response.statusCode).toBe(201)
      expect(await readCalls()).toBe(1)
    })

    it('não chama a IA quando a cota acabou', async () => {
      await seedUsage(FREE_LIMIT)

      const response = await app.inject({ method: 'POST', url: '/api/subjects/text', payload: { text: SUBJECT_TEXT } })

      expect(response.statusCode).toBe(402)
      expect(response.json()).toMatchObject({ limited: true, usage: { used: FREE_LIMIT, max: FREE_LIMIT } })
      expect(mockCreateMessage).not.toHaveBeenCalled()
    })

    it('não cobra para listar as disciplinas de um ementário', async () => {
      const text = [SUBJECT_TEXT, SUBJECT_TEXT.replace('Cálculo I', 'Álgebra Linear')].join('\n\n')

      const response = await app.inject({ method: 'POST', url: '/api/subjects/text', payload: { text } })

      expect(response.statusCode).toBe(200)
      expect(response.json()).toMatchObject({ isEmentario: true })
      expect(mockCreateMessage).not.toHaveBeenCalled()
      expect(await readCalls()).toBe(0)
    })

    it('cobra uma chamada por disciplina escolhida no ementário', async () => {
      mockCreateMessage.mockResolvedValue(AI_SUBJECT)

      const response = await app.inject({
        method: 'POST', url: '/api/subjects/ementario/complete',
        payload: { source_type: 'text', entries: [{ source_text: SUBJECT_TEXT }, { source_text: SUBJECT_TEXT }] },
      })

      expect(response.statusCode).toBe(201)
      expect(await readCalls()).toBe(2)
    })

    it('não analisa parte do ementário quando o saldo não cobre todas as escolhidas', async () => {
      await seedUsage(FREE_LIMIT - 1)

      const response = await app.inject({
        method: 'POST', url: '/api/subjects/ementario/complete',
        payload: { source_type: 'text', entries: [{ source_text: SUBJECT_TEXT }, { source_text: SUBJECT_TEXT }] },
      })

      expect(response.statusCode).toBe(402)
      expect(mockCreateMessage).not.toHaveBeenCalled()
      expect(await readCalls()).toBe(FREE_LIMIT - 1)
    })

    it('estorna só as disciplinas em que a IA não respondeu', async () => {
      mockCreateMessage
        .mockRejectedValueOnce(new Error('IA indisponível'))
        .mockImplementationOnce(() => new Promise(resolve => setTimeout(() => resolve(AI_SUBJECT), 100)))

      const response = await app.inject({
        method: 'POST', url: '/api/subjects/ementario/complete',
        payload: { source_type: 'text', entries: [{ source_text: SUBJECT_TEXT }, { source_text: SUBJECT_TEXT }] },
      })

      expect(response.statusCode).toBe(500)
      expect(await readCalls()).toBe(1)
    })
  })

  describe('estorno', () => {
    it.each(['2027', '2027-02-30', 'amanhã'])('recusa a data de prova %s antes de gastar IA', async (examDate) => {
      mockCreateMessage.mockResolvedValue(AI_PLAN)

      const response = await postPlan({ exam_date: examDate })

      expect(response.statusCode).toBe(400)
      expect(mockCreateMessage).not.toHaveBeenCalled()
      expect(await readCalls()).toBe(0)
    })

    it('não estorna quando o banco recusa o plano depois da IA', async () => {
      mockCreateMessage.mockResolvedValueOnce(AI_PLAN)

      // O Postgres não aceita o caractere nulo em texto
      const response = await postPlan({ student_profile: { application_context: 'a\u0000b' } })

      expect(response.statusCode).toBe(500)
      expect(mockCreateMessage).toHaveBeenCalledTimes(1)
      expect(await readCalls()).toBe(1)
    })

    it('não estorna quando o aluno induz a IA a responder fora do formato', async () => {
      mockCreateMessage.mockResolvedValueOnce(aiMessage('Claro! Aqui vai um poema.'))

      const response = await postPlan()

      expect(response.statusCode).toBe(502)
      expect(await readCalls()).toBe(1)
    })

    it('não estorna nem grava quando o plano da IA vem sem os campos que a tela usa', async () => {
      mockCreateMessage.mockResolvedValueOnce(aiMessage(JSON.stringify({ title: 'Plano', total_weeks: 1, schedule: [{ week: 1 }] })))

      const response = await postPlan()

      expect(response.statusCode).toBe(502)
      expect(await readCalls()).toBe(1)
      expect(await countPlans()).toBe(0)
    })

    it('estorna quando a IA está fora do ar', async () => {
      mockCreateMessage.mockRejectedValueOnce(new Error('IA indisponível'))

      const response = await postPlan()

      expect(response.statusCode).toBe(500)
      expect(await readCalls()).toBe(0)
    })

    it('cobra uma chamada pelo plano criado com data válida', async () => {
      mockCreateMessage.mockResolvedValueOnce(AI_PLAN)

      const response = await postPlan({ exam_date: '2030-06-15' })

      expect(response.statusCode).toBe(201)
      expect(await readCalls()).toBe(1)
    })
  })

  describe('virada do mês', () => {
    it.each([
      ['a data de reset já passou', new Date(Date.now() - HOUR_MS).toISOString()],
      ['a data de reset nunca foi definida', null],
    ])('recomeça a contagem quando %s', async (_description, resetAt) => {
      await seedUsage(FREE_LIMIT, resetAt)

      const result = await checkAndIncrementApiCall(userId, 'free')

      expect(result.allowed).toBe(true)
      const usage = await readUsage()
      expect(usage.api_calls_this_month).toBe(1)
      expect(new Date(usage.api_calls_reset_at!).getTime()).toBeGreaterThan(Date.now())
    })
  })

  // O JWT continua válido por até 1h depois de DELETE /api/account: sem a linha em
  // public.users não há cota a cobrar, então a IA não pode ser chamada.
  describe('conta excluída com token ainda válido', () => {
    const DIAGNOSE_BODY = {
      subject_name: 'Cálculo I', topics: ['Limites'], prior_knowledge_level: 3,
      learning_formats: ['leitura'], application_context: 'Prova', weekly_hours: 6,
    }
    const CHECKIN_BODY = {
      week: 1, topics_covered: ['Limites'], mastery_criteria_results: [], spaced_reviews_done: true,
      difficulties: 'Nenhuma', hours_studied_this_week: 8, hours_planned_this_week: 10, application_context: 'Prova',
    }

    beforeEach(async () => {
      mockCreateMessage.mockResolvedValue(AI_SUBJECT)
      await deleteTestUser(userId)
    })

    it('não cobra a cota de quem não existe mais', async () => {
      await expect(checkAndIncrementApiCall(userId, 'free')).rejects.toBeInstanceOf(AccountNotFoundError)
    })

    it.each([
      ['/api/subjects/text', { text: SUBJECT_TEXT }],
      ['/api/skills/diagnose', DIAGNOSE_BODY],
      ['/api/skills/checkin', CHECKIN_BODY],
    ])('responde 401 em %s sem chamar a IA', async (url, payload) => {
      const response = await app.inject({ method: 'POST', url, payload })

      expect(response.statusCode).toBe(401)
      expect(mockCreateMessage).not.toHaveBeenCalled()
    })
  })

  describe('chamada direta pelo cliente', () => {
    it.each(['consume_api_calls', 'refund_api_calls'])('não executa %s', async (functionName) => {
      await seedUsage(5)
      const attacker = await signInAsTestUser(userId)

      const { error } = await attacker.rpc(functionName, {
        p_user_id: userId, p_amount: 1, ...(functionName === 'consume_api_calls' ? { p_limit: 10 } : {}),
      })

      expect(error?.code).toBe('42501')
      expect(await readCalls()).toBe(5)
    })
  })
})
