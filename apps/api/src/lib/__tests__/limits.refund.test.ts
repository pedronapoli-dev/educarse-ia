/**
 * Unit tests for plan counting and API call refunds in apps/api/src/lib/limits.ts
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'

const { mockFrom, mockRpc, queryCalls, queueResult } = vi.hoisted(() => {
  type QueryResult = { data?: unknown; error: unknown; count?: number | null }
  const results: QueryResult[] = []
  const queryCalls: { method: string; args: unknown[] }[] = []
  const nextResult = (): QueryResult => results.shift() ?? { data: null, error: null }

  const queryChain: Record<string, unknown> = {}
  for (const method of ['select', 'eq']) {
    queryChain[method] = vi.fn((...args: unknown[]) => {
      queryCalls.push({ method, args })
      return queryChain
    })
  }
  queryChain.then = (onFulfilled: (result: QueryResult) => unknown, onRejected?: (error: unknown) => unknown) =>
    Promise.resolve(nextResult()).then(onFulfilled, onRejected)

  return {
    mockFrom:    vi.fn(() => queryChain),
    mockRpc:     vi.fn(),
    queryCalls,
    queueResult: (result: QueryResult) => { results.push(result) },
  }
})

vi.mock('../supabase', () => ({ supabase: { from: mockFrom, rpc: mockRpc } }))

import { recordBilledResponse } from '../ai-billing'
import { countUserPlans, refundApiCall, runWithApiCallRefund } from '../limits'

beforeEach(() => {
  vi.clearAllMocks()
  queryCalls.length = 0
  mockRpc.mockResolvedValue({ error: null })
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

const refundOf = (amount: number) => ['refund_api_calls', { p_user_id: 'user-1', p_amount: amount }]

describe('refundApiCall', () => {
  it('devolve uma chamada consumida', async () => {
    await refundApiCall('user-1')

    expect(mockRpc.mock.calls).toEqual([refundOf(1)])
  })

  it('registra o erro quando não consegue estornar', async () => {
    mockRpc.mockResolvedValueOnce({ error: new Error('db indisponível') })

    await expect(refundApiCall('user-1')).resolves.toBeUndefined()
    expect(console.error).toHaveBeenCalled()
  })
})

describe('runWithApiCallRefund', () => {
  const generationError = new Error('falha')

  it('não estorna quando a IA respondeu', async () => {
    const run = async () => { recordBilledResponse(); return 'plano' }

    await expect(runWithApiCallRefund('user-1', run)).resolves.toBe('plano')
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('estorna e repropaga o erro quando a IA não respondeu', async () => {
    const run = async () => { throw generationError }

    await expect(runWithApiCallRefund('user-1', run)).rejects.toBe(generationError)
    expect(mockRpc.mock.calls).toEqual([refundOf(1)])
  })

  it('não estorna quando a falha acontece depois da resposta da IA', async () => {
    const run = async () => { recordBilledResponse(); throw generationError }

    await expect(runWithApiCallRefund('user-1', run)).rejects.toBe(generationError)
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('estorna quando o resultado não precisou de IA', async () => {
    await expect(runWithApiCallRefund('user-1', async () => 'ementário')).resolves.toBe('ementário')
    expect(mockRpc.mock.calls).toEqual([refundOf(1)])
  })

  it('estorna só a parte que a IA não respondeu', async () => {
    const run = async () => { recordBilledResponse(); throw generationError }

    await expect(runWithApiCallRefund('user-1', run, 3)).rejects.toBe(generationError)
    expect(mockRpc.mock.calls).toEqual([refundOf(2)])
  })

  it('não estorna em excesso quando uma chamada usa várias respostas da IA', async () => {
    const run = async () => { recordBilledResponse(); recordBilledResponse() }

    await runWithApiCallRefund('user-1', run)
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('não mistura respostas de gerações simultâneas', async () => {
    const billedRun = async () => { await Promise.resolve(); recordBilledResponse() }
    const failedRun = async () => { await Promise.resolve(); throw generationError }

    await Promise.allSettled([runWithApiCallRefund('user-2', billedRun), runWithApiCallRefund('user-1', failedRun)])
    expect(mockRpc.mock.calls).toEqual([refundOf(1)])
  })
})
