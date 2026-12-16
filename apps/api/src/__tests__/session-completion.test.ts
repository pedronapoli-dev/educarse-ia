/**
 * Conclusão de sessões do cronograma: o dia marcado no JSONB e a linha em
 * study_sessions precisam contar a mesma história, inclusive com cliques
 * repetidos e abas abertas ao mesmo tempo.
 *
 * Banco, rota e service reais.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import type { FastifyInstance } from 'fastify'
import type { ScheduleWeek } from '@educarseia/types'
import { plansRoutes } from '../routes/plans'
import { createTestUser, deleteTestUser, getAdmin } from './helpers/fixtures'
import { buildTestApp } from './helpers/setup'

const scheduleDay = (day: number, topic: string) => ({
  day, topic, duration_minutes: 60, type: 'teoria' as const, priority: 'media' as const, completed: false,
})

const SCHEDULE: ScheduleWeek[] = [
  { week: 1, focus: 'Limites', days: [scheduleDay(1, 'Limites laterais'), scheduleDay(2, 'Continuidade'), scheduleDay(3, 'Assíntotas')] },
  { week: 2, focus: 'Derivadas', days: [scheduleDay(1, 'Regra da cadeia'), scheduleDay(2, 'Derivada implícita'), scheduleDay(3, 'Taxas relacionadas')] },
]
const TOTAL_DAYS = 6

describe('conclusão de sessões do cronograma', () => {
  const admin = getAdmin()
  let app: FastifyInstance
  let userId: string
  let planId: string

  beforeEach(async () => {
    userId = await createTestUser()
    app = await buildTestApp(userId, async (fastify) => {
      await fastify.register(plansRoutes, { prefix: '/api/plans' })
    })

    const { data: subject, error: subjectError } = await admin
      .from('subjects').insert({ user_id: userId, name: 'Cálculo I', topics: ['Limites'] }).select('id').single()
    if (subjectError) throw new Error(`Falha ao criar ementa: ${subjectError.message}`)

    const { data: plan, error: planError } = await admin.from('plans').insert({
      user_id: userId, subject_id: subject.id, title: 'Plano', hours_per_day: 2, days_per_week: 3,
      total_weeks: 2, schedule: SCHEDULE,
    }).select('id').single()
    if (planError) throw new Error(`Falha ao criar plano: ${planError.message}`)
    planId = plan.id as string
  })

  afterEach(async () => {
    await app?.close()
    if (userId) await deleteTestUser(userId)
  })

  const complete = (week: number, day: number, durationActual?: number) =>
    app.inject({
      method: 'PATCH',
      url: `/api/plans/${planId}/session`,
      payload: { week, day, ...(durationActual !== undefined && { duration_actual: durationActual }) },
    })

  const readSessions = async () => {
    const { data, error } = await admin.from('study_sessions')
      .select('week, day, topic, duration_actual, completed').eq('plan_id', planId).order('week').order('day')
    if (error) throw new Error(`Falha ao ler sessões: ${error.message}`)
    return data
  }

  const readPlan = async () => {
    const { data, error } = await admin.from('plans').select('schedule, progress, status').eq('id', planId).single()
    if (error) throw new Error(`Falha ao ler plano: ${error.message}`)
    return data as { schedule: ScheduleWeek[]; progress: number; status: string }
  }

  const completedDays = (schedule: ScheduleWeek[]) =>
    schedule.flatMap(week => week.days.filter(day => day.completed).map(day => `${week.week}-${day.day}`)).sort()

  it('grava o tópico do dia concluído', async () => {
    const response = await complete(2, 1, 45)

    expect(response.statusCode).toBe(200)
    expect(await readSessions()).toEqual([
      { week: 2, day: 1, topic: 'Regra da cadeia', duration_actual: 45, completed: true },
    ])
  })

  it('concluir o mesmo dia duas vezes deixa uma linha e o mesmo progresso', async () => {
    await complete(1, 1)
    const afterFirst = await readPlan()

    const second = await complete(1, 1)

    expect(second.statusCode).toBe(200)
    expect(await readSessions()).toHaveLength(1)
    expect(await readPlan()).toEqual(afterFirst)
    expect(afterFirst.progress).toBe(Math.round(100 / TOTAL_DAYS))
  })

  it.each([
    ['semana inexistente', 9, 1],
    ['dia inexistente', 1, 9],
  ])('%s → 404 sem gravar nada', async (_case, week, day) => {
    const before = await readPlan()

    const response = await complete(week, day)

    expect(response.statusCode).toBe(404)
    expect(response.json()).toEqual({ error: expect.any(String) })
    expect(await readSessions()).toEqual([])
    expect(await readPlan()).toEqual(before)
  })

  it('plano de outro aluno → 404', async () => {
    const otherUserId = await createTestUser()
    try {
      const otherApp = await buildTestApp(otherUserId, async (fastify) => {
        await fastify.register(plansRoutes, { prefix: '/api/plans' })
      })
      const response = await otherApp.inject({ method: 'PATCH', url: `/api/plans/${planId}/session`, payload: { week: 1, day: 1 } })
      await otherApp.close()

      expect(response.statusCode).toBe(404)
      expect(await readSessions()).toEqual([])
    } finally {
      await deleteTestUser(otherUserId)
    }
  })

  it('conclusões simultâneas de dias diferentes ficam todas gravadas', async () => {
    const allDays = SCHEDULE.flatMap(week => week.days.map(day => ({ week: week.week, day: day.day })))

    const responses = await Promise.all(allDays.map(({ week, day }) => complete(week, day)))

    expect(responses.map(response => response.statusCode)).toEqual(allDays.map(() => 200))
    const plan = await readPlan()
    const sessions = await readSessions()
    expect(completedDays(plan.schedule)).toHaveLength(TOTAL_DAYS)
    expect(sessions.map(session => `${session.week}-${session.day}`).sort()).toEqual(completedDays(plan.schedule))
    expect(plan.progress).toBe(100)
    expect(plan.status).toBe('completed')
  })

  it('cliques repetidos ao mesmo tempo no mesmo dia gravam uma linha', async () => {
    const responses = await Promise.all(Array.from({ length: 5 }, () => complete(1, 2)))

    expect(responses.map(response => response.statusCode)).toEqual([200, 200, 200, 200, 200])
    expect(await readSessions()).toHaveLength(1)
    expect(completedDays((await readPlan()).schedule)).toEqual(['1-2'])
  })
})
