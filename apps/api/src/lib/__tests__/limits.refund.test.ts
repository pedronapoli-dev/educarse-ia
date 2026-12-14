/**
 * Unit tests for plan counting and API call refunds in apps/api/src/lib/limits.ts
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'

const { mockFrom, queryCalls, queueResult } = vi.hoisted(() => {
  type QueryResult = { data?: unknown; error: unknown; count?: number | null }
  const results: QueryResult[] = []
  const queryCalls: { method: string; args: unknown[] }[] = []
  const nextResult = (): QueryResult => results.shift() ?? { data: null, error: null }

  const queryChain: Record<string, unknown> = {}
  for (const method of ['select', 'update', 'eq']) {
    queryChain[method] = vi.fn((...args: unknown[]) => {
      queryCalls.push({ method, args })
      return queryChain
    })
  }
  queryChain.single = vi.fn(() => Promise.resolve(nextResult()))
  queryChain.then = (onFulfilled: (result: QueryResult) => unknown, onRejected?: (error: unknown) => unknown) =>
    Promise.resolve(nextResult()).then(onFulfilled, onRejected)

  return {
    mockFrom:    vi.fn(() => queryChain),
    queryCalls,
    queueResult: (result: QueryResult) => { results.push(result) },
  }
})

vi.mock('../supabase', () => ({ supabase: { from: mockFrom } }))

import { countUserPlans, refundApiCall, runWithApiCallRefund } from '../limits'

const updatesSent = () => queryCalls.filter(call => call.method === 'update').map(call => call.args[0])

beforeEach(() => {
  vi.clearAllMocks()
  queryCalls.length = 0
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

describe('countUserPlans', () => {
  it('conta os planos atuais do usuário', async () => {
    queueResult({ error: null, count: 3 })

    await expect(countUserPlans('user-1')).resolves.toBe(3)
    expect(mockFrom).toHaveBeenCalledWith('plans')
    expect(queryCalls).toContainEqual({ method: 'select', args: ['id', { count: 'exact', head: true }] })
    expect(queryCalls).toContainEqual({ method: 'eq', args: ['user_id', 'user-1'] })
  })

  it('retorna 0 quando o usuário não tem planos', async () => {
    queueResult({ error: null, count: null })

    await expect(countUserPlans('user-1')).resolves.toBe(0)
  })

  it('propaga erro do banco em vez de liberar o limite', async () => {
    queueResult({ error: new Error('db indisponível'), count: null })

    await expect(countUserPlans('user-1')).rejects.toThrow('db indisponível')
  })
})

describe('refundApiCall', () => {
  it('devolve uma chamada consumida', async () => {
    queueResult({ data: { api_calls_this_month: 4 }, error: null })
    queueResult({ error: null })

    await refundApiCall('user-1')

    expect(updatesSent()).toEqual([{ api_calls_this_month: 3 }])
  })

  it('não deixa o contador negativo', async () => {
    queueResult({ data: { api_calls_this_month: 0 }, error: null })

    await refundApiCall('user-1')

    expect(updatesSent()).toEqual([])
  })

  it('registra o erro quando não consegue ler o uso', async () => {
    queueResult({ data: null, error: new Error('db indisponível') })

    await expect(refundApiCall('user-1')).resolves.toBeUndefined()
    expect(console.error).toHaveBeenCalled()
    expect(updatesSent()).toEqual([])
  })
})

describe('runWithApiCallRefund', () => {
  it('retorna o resultado sem estornar quando a geração dá certo', async () => {
    await expect(runWithApiCallRefund('user-1', async () => 'plano')).resolves.toBe('plano')
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it('estorna a chamada e repropaga o erro quando a geração falha', async () => {
    queueResult({ data: { api_calls_this_month: 2 }, error: null })
    queueResult({ error: null })
    const generationError = new Error('IA indisponível')

    await expect(runWithApiCallRefund('user-1', async () => { throw generationError })).rejects.toBe(generationError)
    expect(updatesSent()).toEqual([{ api_calls_this_month: 1 }])
  })
})
