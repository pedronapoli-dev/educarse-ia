/**
 * Unit tests for apps/api/src/lib/cooldowns.ts
 *
 * claimSkillUsage: parâmetros enviados ao RPC claim_skill_usage (24h checkin /
 * 168h recalibrate, escopo por plan_id ou por usuário), tradução da recusa para
 * CooldownResponse e fail open. releaseSkillUsage e runWithSkillUsage: a reserva
 * só é apagada quando a habilidade falha.
 *
 * A janela de tempo e a atomicidade são decididas no Postgres e testadas em
 * src/__tests__/concurrent-limits.test.ts.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'

// ── Mock Supabase ─────────────────────────────────────────────────────────────

const { mockRpc, mockClaimResult, mockFrom, mockDelete, mockEq } = vi.hoisted(() => {
  const mockClaimResult = vi.fn()
  const mockRpc = vi.fn(() => ({ maybeSingle: mockClaimResult }))
  const chain: Record<string, ReturnType<typeof vi.fn>> = {}
  const mockEq = vi.fn(() => chain)
  const mockDelete = vi.fn(() => chain)
  chain.delete = mockDelete
  chain.eq = mockEq
  chain.then = vi.fn((resolve: (value: { error: null }) => unknown) => resolve({ error: null }))
  const mockFrom = vi.fn(() => chain)
  return { mockRpc, mockClaimResult, mockFrom, mockDelete, mockEq }
})

vi.mock('../supabase', () => ({
  supabase: { rpc: mockRpc, from: mockFrom },
}))

// ── Imports após mock ─────────────────────────────────────────────────────────

import { claimSkillUsage, releaseSkillUsage, runWithSkillUsage } from '../cooldowns'

beforeEach(() => {
  vi.clearAllMocks()
})

// ── claimSkillUsage ───────────────────────────────────────────────────────────

describe('claimSkillUsage', () => {
  it('reserva checkin com cooldown de 24h no escopo do plano', async () => {
    mockClaimResult.mockResolvedValueOnce({ data: { allowed: true, usage_id: 'usage-1', retry_at: null }, error: null })

    const claim = await claimSkillUsage('u1', 'p1', 'checkin')

    expect(mockRpc).toHaveBeenCalledWith('claim_skill_usage', {
      p_user_id: 'u1', p_plan_id: 'p1', p_skill_type: 'checkin', p_cooldown_hours: 24,
    })
    expect(claim).toEqual({ allowed: true, usageId: 'usage-1' })
  })

  it('reserva recalibrate com cooldown de 168h e plan_id nulo quando ausente (Phase 1)', async () => {
    mockClaimResult.mockResolvedValueOnce({ data: { allowed: true, usage_id: 'usage-2', retry_at: null }, error: null })

    await claimSkillUsage('u1', undefined, 'recalibrate')

    expect(mockRpc).toHaveBeenCalledWith('claim_skill_usage', {
      p_user_id: 'u1', p_plan_id: null, p_skill_type: 'recalibrate', p_cooldown_hours: 168,
    })
  })

  it('traduz a recusa em CooldownResponse com a mensagem da habilidade', async () => {
    mockClaimResult.mockResolvedValueOnce({
      data: { allowed: false, usage_id: null, retry_at: '2026-06-11T00:00:00+00:00' }, error: null,
    })

    const claim = await claimSkillUsage('u1', 'p1', 'checkin')

    expect(claim).toEqual({
      allowed: false,
      cooldown: {
        cooldown: true,
        retry_at: '2026-06-11T00:00:00.000Z',
        message:  'Você já fez check-in recentemente. Tente novamente mais tarde.',
      },
    })
  })

  it('usa a mensagem de recalibração quando recusa recalibrate', async () => {
    mockClaimResult.mockResolvedValueOnce({
      data: { allowed: false, usage_id: null, retry_at: '2026-06-17T00:00:00+00:00' }, error: null,
    })

    const claim = await claimSkillUsage('u1', 'p1', 'recalibrate')

    expect(claim.cooldown?.message).toMatch(/recalibr/i)
  })

  it('falha aberta, sem reserva, quando o banco retorna erro', async () => {
    mockClaimResult.mockResolvedValueOnce({ data: null, error: { message: 'DB error' } })

    const claim = await claimSkillUsage('u1', 'p1', 'checkin')

    expect(claim).toEqual({ allowed: true })
  })
})

// ── releaseSkillUsage ─────────────────────────────────────────────────────────

describe('releaseSkillUsage', () => {
  it('apaga a reserva do próprio usuário', async () => {
    await releaseSkillUsage('u1', { allowed: true, usageId: 'usage-1' })

    expect(mockFrom).toHaveBeenCalledWith('skill_usage_log')
    expect(mockDelete).toHaveBeenCalled()
    expect(mockEq).toHaveBeenCalledWith('id', 'usage-1')
    expect(mockEq).toHaveBeenCalledWith('user_id', 'u1')
  })

  it('não faz nada quando não houve reserva', async () => {
    await releaseSkillUsage('u1', { allowed: true })

    expect(mockFrom).not.toHaveBeenCalled()
  })
})

// ── runWithSkillUsage ─────────────────────────────────────────────────────────

describe('runWithSkillUsage', () => {
  const claim = { allowed: true, usageId: 'usage-1' }

  it('mantém a reserva quando a habilidade termina', async () => {
    const result = await runWithSkillUsage('u1', claim, async () => 'ok')

    expect(result).toBe('ok')
    expect(mockDelete).not.toHaveBeenCalled()
  })

  it('apaga a reserva e repassa o erro quando a habilidade falha', async () => {
    const failure = new Error('IA indisponível')

    await expect(runWithSkillUsage('u1', claim, async () => { throw failure })).rejects.toBe(failure)

    expect(mockEq).toHaveBeenCalledWith('id', 'usage-1')
  })
})
