import { describe, it, expect, vi, beforeEach } from 'vitest'

interface CompletedSessionRow {
  week:         number
  day:          number
  topic:        string
  completed_at: string
}

const { mockFrom, tableData } = vi.hoisted(() => {
  const tableData: { schedule: unknown[]; sessions: CompletedSessionRow[] } = { schedule: [], sessions: [] }
  const mockFrom = vi.fn((table: string) => {
    const queryChain: Record<string, unknown> = {}
    for (const method of ['select', 'eq', 'gte', 'not']) queryChain[method] = vi.fn(() => queryChain)
    queryChain.single = vi.fn(() => Promise.resolve({ data: { schedule: tableData.schedule }, error: null }))
    queryChain.then = (onFulfilled: (result: { data: unknown[]; error: null }) => unknown) =>
      Promise.resolve({ data: table === 'study_sessions' ? tableData.sessions : [], error: null }).then(onFulfilled)
    return queryChain
  })
  return { mockFrom, tableData }
})

vi.mock('../../supabase', () => ({ supabase: { from: mockFrom } }))

import { getSpacedReviewStatus } from '../supabaseTools'

const SCOPE = { userId: 'user-1', planId: 'plan-1' }
const SINCE = '2026-12-09T00:00:00.000Z'
const IN_WINDOW = '2026-12-12T10:00:00.000Z'
const BEFORE_WINDOW = '2026-12-01T10:00:00.000Z'

const theoryDay = (day: number, topic: string) => ({ day, topic, type: 'teoria', completed: false })
const reviewDay = (day: number, topic: string) => ({ day, topic, type: 'revisao', review_of: [topic], completed: false })

const completedSession = (week: number, day: number, topic: string, completedAt = IN_WINDOW): CompletedSessionRow =>
  ({ week, day, topic, completed_at: completedAt })

beforeEach(() => {
  vi.clearAllMocks()
  tableData.schedule = []
  tableData.sessions = []
})

describe('getSpacedReviewStatus', () => {
  it('não conta sessões de teoria como revisões concluídas', async () => {
    tableData.schedule = [{ week: 1, days: [theoryDay(1, 'Limites'), theoryDay(2, 'Derivadas'), reviewDay(3, 'Limites')] }]
    tableData.sessions = [completedSession(1, 1, 'Limites'), completedSession(1, 2, 'Derivadas')]

    const status = await getSpacedReviewStatus(SCOPE, { since_date: SINCE })

    expect(status.reviews_completed).toBe(0)
  })

  it('uma sessão de teoria no mesmo tópico não esconde a revisão perdida', async () => {
    tableData.schedule = [{ week: 1, days: [theoryDay(1, 'Limites'), reviewDay(2, 'Limites'), theoryDay(3, 'Derivadas')] }]
    tableData.sessions = [completedSession(1, 1, 'Limites'), completedSession(1, 3, 'Derivadas')]

    const status = await getSpacedReviewStatus(SCOPE, { since_date: SINCE })

    expect(status).toEqual({ reviews_due: 1, reviews_completed: 0, missed_topics: ['Limites'] })
  })

  it('conta só as revisões concluídas dentro da janela, sem marcar as anteriores como perdidas', async () => {
    tableData.schedule = [
      { week: 1, days: [theoryDay(1, 'Limites'), reviewDay(2, 'Limites')] },
      { week: 2, days: [theoryDay(1, 'Derivadas'), reviewDay(2, 'Derivadas')] },
    ]
    tableData.sessions = [
      completedSession(1, 1, 'Limites', BEFORE_WINDOW),
      completedSession(1, 2, 'Limites', BEFORE_WINDOW),
      completedSession(2, 1, 'Derivadas'),
      completedSession(2, 2, 'Derivadas'),
    ]

    const status = await getSpacedReviewStatus(SCOPE, { since_date: SINCE })

    expect(status).toEqual({ reviews_due: 2, reviews_completed: 1, missed_topics: [] })
  })

  it('revisões ainda à frente do progresso do aluno não são devidas nem perdidas', async () => {
    tableData.schedule = [
      { week: 1, days: [theoryDay(1, 'Limites'), theoryDay(2, 'Derivadas')] },
      { week: 2, days: [reviewDay(1, 'Limites')] },
    ]
    tableData.sessions = [completedSession(1, 1, 'Limites')]

    const status = await getSpacedReviewStatus(SCOPE, { since_date: SINCE })

    expect(status).toEqual({ reviews_due: 0, reviews_completed: 0, missed_topics: [] })
  })
})
