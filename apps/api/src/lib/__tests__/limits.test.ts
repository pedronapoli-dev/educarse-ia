/**
 * Unit tests for apps/api/src/lib/limits.ts
 *
 * Testa checkPlansLimit e checkAndIncrementApiCall para todos os tiers, aviso de
 * 80% e fail-open em erro de DB. Atomicidade e reset mensal vivem no Postgres:
 * ver src/__tests__/quota-bypass.test.ts.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'

// ── Mock Supabase — vi.hoisted() garante inicialização antes do hoist de vi.mock ─

const { mockMaybeSingle, mockRpc } = vi.hoisted(() => {
  const mockMaybeSingle = vi.fn()
  return { mockMaybeSingle, mockRpc: vi.fn(() => ({ maybeSingle: mockMaybeSingle })) }
})

vi.mock('../supabase', () => ({ supabase: { rpc: mockRpc } }))

// ── Imports após mock ─────────────────────────────────────────────────────────

import { checkPlansLimit, checkAndIncrementApiCall } from '../limits'

// ── checkPlansLimit ───────────────────────────────────────────────────────────

describe('checkPlansLimit', () => {
  it('permite plano free com 0 planos (max=2)', async () => {
    const r = await checkPlansLimit('u1', 'free', 0)
    expect(r.allowed).toBe(true)
    expect(r.limited).toBeUndefined()
  })

  it('permite plano free com 1 plano (max=2)', async () => {
    const r = await checkPlansLimit('u1', 'free', 1)
    expect(r.allowed).toBe(true)
  })

  it('bloqueia plano free ao atingir 2 planos (max=2)', async () => {
    const r = await checkPlansLimit('u1', 'free', 2)
    expect(r.allowed).toBe(false)
    expect(r.limited).toBeDefined()
    expect(r.limited!.usage.used).toBe(2)
    expect(r.limited!.usage.max).toBe(2)
    expect(r.limited!.upgrade_url).toBe('/planos')
  })

  it('bloqueia plano basic ao atingir 10 planos (max=10)', async () => {
    const r = await checkPlansLimit('u1', 'basic', 10)
    expect(r.allowed).toBe(false)
    expect(r.limited!.usage.max).toBe(10)
  })

  it('permite plano pro com qualquer quantidade (max=null)', async () => {
    const r = await checkPlansLimit('u1', 'pro', 999)
    expect(r.allowed).toBe(true)
    expect(r.limited).toBeUndefined()
  })

  it('permite plano max com qualquer quantidade (max=null)', async () => {
    const r = await checkPlansLimit('u1', 'max', 999)
    expect(r.allowed).toBe(true)
  })

  it('permite plano beta com qualquer quantidade (max=null)', async () => {
    const r = await checkPlansLimit('u1', 'beta', 999)
    expect(r.allowed).toBe(true)
  })

  it('calcula percent corretamente (2/2 = 100%)', async () => {
    const r = await checkPlansLimit('u1', 'free', 2)
    expect(r.limited!.usage.percent).toBe(100)
  })
})

// ── checkAndIncrementApiCall ──────────────────────────────────────────────────

describe('checkAndIncrementApiCall', () => {
  const quotaReturns = (data: unknown, error: unknown = null) => {
    mockMaybeSingle.mockResolvedValueOnce({ data, error })
  }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
  })

  it.each([
    ['free', 10], ['basic', 30], ['pro', 100], ['beta', 100], ['max', null],
  ] as const)('cobra uma chamada do plano %s com limite %s', async (plan, limit) => {
    quotaReturns({ allowed: true, used: 1 })

    const result = await checkAndIncrementApiCall('u1', plan)

    expect(result).toEqual({ allowed: true })
    expect(mockRpc).toHaveBeenCalledExactlyOnceWith('consume_api_calls', { p_user_id: 'u1', p_amount: 1, p_limit: limit })
  })

  it('cobra várias chamadas de uma vez', async () => {
    quotaReturns({ allowed: true, used: 5 })

    await checkAndIncrementApiCall('u1', 'basic', 5)

    expect(mockRpc).toHaveBeenCalledExactlyOnceWith('consume_api_calls', { p_user_id: 'u1', p_amount: 5, p_limit: 30 })
  })

  it('plano ilimitado nunca recebe aviso de uso', async () => {
    quotaReturns({ allowed: true, used: 5000 })

    expect(await checkAndIncrementApiCall('u1', 'max')).toEqual({ allowed: true })
  })

  it.each([
    ['o DB retorna erro', { message: 'DB error' }],
    ['o usuário não existe', null],
  ])('falha aberta e registra quando %s', async (_description, error) => {
    quotaReturns(null, error)

    expect(await checkAndIncrementApiCall('u1', 'free')).toEqual({ allowed: true })
    expect(console.error).toHaveBeenCalled()
  })

  it('bloqueia com o uso atual quando a cota acabou', async () => {
    quotaReturns({ allowed: false, used: 10 })

    expect(await checkAndIncrementApiCall('u1', 'free')).toEqual({
      allowed: false,
      limited: { limited: true, upgrade_url: '/planos', usage: { used: 10, max: 10, percent: 100 } },
    })
  })

  it('avisa a partir de 80% de uso', async () => {
    quotaReturns({ allowed: true, used: 8 })

    expect(await checkAndIncrementApiCall('u1', 'free')).toEqual({
      allowed: true,
      warning: { warning: true, usage: { used: 8, max: 10, percent: 80 } },
    })
  })

  it('não avisa abaixo de 80%', async () => {
    quotaReturns({ allowed: true, used: 7 })

    expect(await checkAndIncrementApiCall('u1', 'free')).toEqual({ allowed: true })
  })
})
