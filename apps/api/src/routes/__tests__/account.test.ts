/**
 * Integration tests for DELETE /api/account (apps/api/src/routes/account.ts)
 *
 * Cobre: 204 encerrando antes a cobrança na Stripe, 204 sem stripe_customer_id,
 * 500 se a busca inicial no supabase falha, e 502 sem excluir a conta se a
 * cobrança não pôde ser encerrada. Mocka supabase com um builder encadeável
 * genérico e o billingService; as regras de cobrança são testadas em
 * src/__tests__/billing-integrity.test.ts.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import Fastify, { type FastifyRequest, type FastifyReply } from 'fastify'

// ── Mocks ──────────────────────────────────────────────────────────────────

const {
  mockFrom, mockDeleteUser, queueResult,
  mockCloseBilling,
} = vi.hoisted(() => {
  type Result = { data: unknown; error: unknown }
  const queue: Result[] = []
  const next = (): Result => queue.shift() ?? { data: null, error: null }

  const raw: Record<string, unknown> = {}
  for (const name of ['select', 'insert', 'update', 'delete', 'eq', 'order']) {
    raw[name] = vi.fn(() => raw)
  }
  raw.single = vi.fn(() => Promise.resolve(next()))
  raw.then = (onFulfilled?: (v: Result) => unknown, onRejected?: (e: unknown) => unknown) =>
    Promise.resolve(next()).then(onFulfilled, onRejected)

  return {
    mockFrom:       vi.fn(() => raw),
    mockDeleteUser: vi.fn(),
    queueResult:    (result: Result) => { queue.push(result) },
    mockCloseBilling: vi.fn(),
  }
})

vi.mock('../../lib/supabase', () => ({
  supabase: { from: mockFrom, auth: { admin: { deleteUser: mockDeleteUser } } },
}))

vi.mock('../../services/billingService', () => ({ closeBilling: mockCloseBilling }))

// ── Imports após mock ─────────────────────────────────────────────────────

import { accountRoutes } from '../account'

const TEST_USER_ID = 'user-1'

const buildApp = async () => {
  const app = Fastify()
  app.decorate('authenticate', async (request: FastifyRequest, _reply: FastifyReply) => {
    request.user = { sub: TEST_USER_ID }
  })
  await app.register(accountRoutes, { prefix: '/api' })
  await app.ready()
  return app
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('DELETE /api/account', () => {
  it('retorna 204, encerra a cobrança e só então exclui o usuário', async () => {
    queueResult({ data: { stripe_customer_id: 'cus_123' }, error: null })
    mockCloseBilling.mockResolvedValueOnce(undefined)
    mockDeleteUser.mockResolvedValueOnce({ error: null })

    const app = await buildApp()
    const res = await app.inject({ method: 'DELETE', url: '/api/account' })

    expect(res.statusCode).toBe(204)
    expect(mockCloseBilling).toHaveBeenCalledWith('cus_123')
    expect(mockCloseBilling.mock.invocationCallOrder[0]).toBeLessThan(mockDeleteUser.mock.invocationCallOrder[0])
    expect(mockDeleteUser).toHaveBeenCalledWith(TEST_USER_ID)
  })

  it('retorna 204 sem chamar a Stripe quando o usuário não tem stripe_customer_id', async () => {
    queueResult({ data: { stripe_customer_id: null }, error: null })
    mockDeleteUser.mockResolvedValueOnce({ error: null })

    const app = await buildApp()
    const res = await app.inject({ method: 'DELETE', url: '/api/account' })

    expect(res.statusCode).toBe(204)
    expect(mockCloseBilling).not.toHaveBeenCalled()
    expect(mockDeleteUser).toHaveBeenCalledWith(TEST_USER_ID)
  })

  it('retorna 500 quando a busca inicial no supabase falha', async () => {
    queueResult({ data: null, error: { message: 'erro de conexão' } })

    const app = await buildApp()
    const res = await app.inject({ method: 'DELETE', url: '/api/account' })

    expect(res.statusCode).toBe(500)
    expect(res.json()).toEqual({ error: 'Erro ao buscar dados da conta.' })
    expect(mockDeleteUser).not.toHaveBeenCalled()
  })

  it('retorna 502 e mantém a conta quando a cobrança não pôde ser encerrada', async () => {
    queueResult({ data: { stripe_customer_id: 'cus_789' }, error: null })
    mockCloseBilling.mockRejectedValueOnce(new Error('Stripe indisponível'))

    const app = await buildApp()
    const res = await app.inject({ method: 'DELETE', url: '/api/account' })

    expect(res.statusCode).toBe(502)
    expect(res.json().error).toContain('Não foi possível cancelar sua assinatura')
    expect(mockDeleteUser).not.toHaveBeenCalled()
  })
})
