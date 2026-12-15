/**
 * Unit tests for apps/api/src/lib/limits.ts
 *
 * Testa checkPlansLimit e checkAndIncrementApiCall para todos os tiers, aviso de
 * 80% e recusa (fail closed) em erro de DB ou conta inexistente. Atomicidade e reset mensal vivem no Postgres:
 * ver src/__tests__/quota-bypass.test.ts.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'

// ── Mock Supabase — vi.hoisted() garante inicialização antes do hoist de vi.mock ─

const { mockMaybeSingle, mockRpc, mockFrom, mockSelect, mockEq } = vi.hoisted(() => {
  const mockMaybeSingle = vi.fn()
  const mockEq = vi.fn(() => ({ maybeSingle: mockMaybeSingle }))
  const mockSelect = vi.fn(() => ({ eq: mockEq }))
  return {
    mockMaybeSingle,
    mockRpc: vi.fn(() => ({ maybeSingle: mockMaybeSingle })),
    mockFrom: vi.fn(() => ({ select: mockSelect })),
    mockSelect,
    mockEq,
  }
})

vi.mock('../supabase', () => ({ supabase: { rpc: mockRpc, from: mockFrom } }))

// ── Imports após mock ─────────────────────────────────────────────────────────

import { AccountNotFoundError, checkPlansLimit, checkAndIncrementApiCall, getUserPlan } from '../limits'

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

  it('repassa o erro do banco em vez de liberar a chamada', async () => {
    const dbError = { message: 'DB error' }
    quotaReturns(null, dbError)

    await expect(checkAndIncrementApiCall('u1', 'free')).rejects.toBe(dbError)
  })

  it('recusa a chamada de uma conta que não existe mais', async () => {
    quotaReturns(null)

    await expect(checkAndIncrementApiCall('u1', 'free')).rejects.toBeInstanceOf(AccountNotFoundError)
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

// ── getUserPlan ───────────────────────────────────────────────────────────────

describe('getUserPlan', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('lê o plano do próprio usuário', async () => {
    mockMaybeSingle.mockResolvedValueOnce({ data: { plan: 'pro' }, error: null })

    expect(await getUserPlan('u1')).toBe('pro')
    expect(mockFrom).toHaveBeenCalledWith('users')
    expect(mockSelect).toHaveBeenCalledWith('plan')
    expect(mockEq).toHaveBeenCalledWith('id', 'u1')
  })

  it('repassa o erro do banco em vez de assumir o plano free', async () => {
    const dbError = { message: 'DB error' }
    mockMaybeSingle.mockResolvedValueOnce({ data: null, error: dbError })

    await expect(getUserPlan('u1')).rejects.toBe(dbError)
  })

  it('recusa uma conta que não existe mais', async () => {
    mockMaybeSingle.mockResolvedValueOnce({ data: null, error: null })

    await expect(getUserPlan('u1')).rejects.toMatchObject({ name: 'AccountNotFoundError', statusCode: 401 })
  })
})
