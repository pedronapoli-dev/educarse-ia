/**
 * Uma consulta que falha não pode virar "aluno sem progresso" para o modelo:
 * a tool lança, e generateWithTools devolve o erro como tool_result com is_error.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'

type QueryResult = { data: unknown; error: unknown }

const { mockFrom, failingTable } = vi.hoisted(() => {
  const failingTable: { name: string | null } = { name: null }
  const okResult = (table: string): QueryResult => table === 'plans'
    ? { data: { schedule: [{ week: 1, days: [{ topic: 'Limites', type: 'revisao', review_of: ['Limites'] }] }], total_weeks: 1, exam_date: null, progress: 0 }, error: null }
    : { data: [], error: null }
  const failure: QueryResult = { data: null, error: { message: 'connection reset', code: '08006' } }

  const mockFrom = vi.fn((table: string) => {
    const result = (): QueryResult => table === failingTable.name ? failure : okResult(table)
    const queryChain: Record<string, unknown> = {}
    for (const method of ['select', 'eq', 'not', 'gte']) queryChain[method] = vi.fn(() => queryChain)
    queryChain.single = vi.fn(() => Promise.resolve(result()))
    queryChain.then = (onFulfilled: (value: QueryResult) => unknown, onRejected?: (reason: unknown) => unknown) =>
      Promise.resolve(result()).then(onFulfilled, onRejected)
    return queryChain
  })
  return { mockFrom, failingTable }
})

vi.mock('../../supabase', () => ({ supabase: { from: mockFrom } }))

import { executeSupabaseTool } from '../supabaseTools'

const SCOPE = { userId: 'user-1', planId: 'plan-1' }

beforeEach(() => {
  vi.clearAllMocks()
  failingTable.name = null
})

describe('erros de banco nas tools de plano', () => {
  it.each([
    ['get_student_progress', 'study_sessions', { week_number: 1 }],
    ['get_student_progress', 'exercises', { week_number: 1 }],
    ['get_student_progress', 'plans', { week_number: 1 }],
    ['get_spaced_review_status', 'plans', {}],
    ['get_spaced_review_status', 'study_sessions', {}],
    ['get_plan_context', 'plans', {}],
  ])('%s lança quando a consulta em %s falha', async (toolName, table, input) => {
    failingTable.name = table

    await expect(executeSupabaseTool(SCOPE, toolName, input)).rejects.toThrow()
  })

  it.each([
    ['get_student_progress', { week_number: 1 }],
    ['get_spaced_review_status', {}],
    ['get_plan_context', {}],
  ])('%s responde normalmente quando nada falha', async (toolName, input) => {
    await expect(executeSupabaseTool(SCOPE, toolName, input)).resolves.toBeDefined()
  })
})
