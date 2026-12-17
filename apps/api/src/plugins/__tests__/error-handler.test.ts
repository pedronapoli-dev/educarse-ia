/**
 * Tests for the global error handler (apps/api/src/plugins/error-handler.ts).
 *
 * Every error leaves the API as `{ error: string }` in pt-BR. Responses a route
 * sends itself (402 LimitedResponse, 429 CooldownResponse) are not touched.
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import type { CooldownResponse, LimitedResponse } from '@educarseia/types'
import { PublicError } from '../../lib/public-error'
import { errorHandlerPlugin } from '../error-handler'
import { reportServerError } from '../../lib/monitoring'

vi.mock('../../lib/monitoring', () => ({ reportServerError: vi.fn() }))

const LIMITED: LimitedResponse = {
  limited: true,
  upgrade_url: '/planos',
  usage: { used: 3, max: 3, percent: 100 },
}

const COOLDOWN: CooldownResponse = {
  cooldown: true,
  retry_at: '2026-12-17T10:00:00.000Z',
  message: 'Aguarde para fazer outro check-in.',
}

let app: FastifyInstance
const logError = vi.fn()

const buildApp = async () => {
  app = Fastify({ logger: false })
  await app.register(errorHandlerPlugin)
  app.addHook('onRequest', async (request) => {
    request.log.error = logError as unknown as typeof request.log.error
  })

  app.post('/plans', {
    schema: {
      body: {
        type: 'object',
        required: ['subject_id'],
        properties: {
          subject_id: { type: 'string' },
          previous_blocks: { type: 'array', maxItems: 20, items: { type: 'string', maxLength: 200 } },
          level: { type: 'string', enum: ['basic', 'advanced'] },
        },
      },
    },
  }, async () => ({ ok: true }))
  app.get('/boom', async () => { throw new Error('connection reset by peer at db.internal:5432') })
  app.get('/client-error', async () => { throw new PublicError(409, 'Esse plano já foi concluído.') })
  app.get('/upstream', async () => { throw new PublicError(502, 'A IA não respondeu. Tente novamente.') })
  app.get('/limited', async (_request, reply) => reply.status(402).send(LIMITED))
  app.get('/cooldown', async (_request, reply) => reply.status(429).send(COOLDOWN))

  await app.ready()
}

afterEach(async () => {
  await app.close()
  logError.mockReset()
  vi.mocked(reportServerError).mockReset()
})

describe('error handler', () => {
  it('turns a schema failure into a 400 that names the field in pt-BR', async () => {
    await buildApp()
    const response = await app.inject({
      method: 'POST', url: '/plans',
      payload: { subject_id: 's-1', previous_blocks: Array.from({ length: 21 }, (_, index) => `bloco ${index}`) },
    })

    expect(response.statusCode).toBe(400)
    expect(response.json()).toEqual({ error: 'previous_blocks: no máximo 20 itens.' })
    expect(reportServerError).not.toHaveBeenCalled()
  })

  it.each([
    [{}, 'subject_id: campo obrigatório.'],
    [{ subject_id: 's-1', level: 'expert' }, 'level: valor não permitido.'],
    [{ subject_id: 's-1', previous_blocks: ['x'.repeat(201)] }, 'previous_blocks[0]: no máximo 200 caracteres.'],
  ])('explains the schema failure of %j', async (payload, message) => {
    await buildApp()
    const response = await app.inject({ method: 'POST', url: '/plans', payload })

    expect(response.statusCode).toBe(400)
    expect(response.json()).toEqual({ error: message })
  })

  it('answers malformed JSON with a pt-BR 400', async () => {
    await buildApp()
    const response = await app.inject({
      method: 'POST', url: '/plans', payload: '{"subject_id":', headers: { 'content-type': 'application/json' },
    })

    expect(response.statusCode).toBe(400)
    expect(response.json()).toEqual({ error: 'Requisição inválida.' })
  })

  it('hides an unknown error behind a generic 500 and logs it', async () => {
    await buildApp()
    const response = await app.inject({ method: 'GET', url: '/boom' })

    expect(response.statusCode).toBe(500)
    expect(response.json()).toEqual({ error: 'Erro interno. Tente novamente em instantes.' })
    expect(logError).toHaveBeenCalledWith(expect.objectContaining({ err: expect.any(Error) }), expect.any(String))
    expect(reportServerError).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('connection reset') }))
  })

  it('sends a 5xx PublicError with its own status and message, and logs it', async () => {
    await buildApp()
    const response = await app.inject({ method: 'GET', url: '/upstream' })

    expect(response.statusCode).toBe(502)
    expect(response.json()).toEqual({ error: 'A IA não respondeu. Tente novamente.' })
    expect(logError).toHaveBeenCalledOnce()
    expect(reportServerError).toHaveBeenCalledOnce()
  })

  it('sends a PublicError with its own status and message', async () => {
    await buildApp()
    const response = await app.inject({ method: 'GET', url: '/client-error' })

    expect(response.statusCode).toBe(409)
    expect(response.json()).toEqual({ error: 'Esse plano já foi concluído.' })
    expect(reportServerError).not.toHaveBeenCalled()
    expect(logError).not.toHaveBeenCalled()
  })

  it('answers an unknown route with a pt-BR 404', async () => {
    await buildApp()
    const response = await app.inject({ method: 'GET', url: '/nope' })

    expect(response.statusCode).toBe(404)
    expect(response.json()).toEqual({ error: 'Rota não encontrada.' })
  })

  it('leaves the 402 LimitedResponse and 429 CooldownResponse shapes untouched', async () => {
    await buildApp()
    const limited = await app.inject({ method: 'GET', url: '/limited' })
    const cooldown = await app.inject({ method: 'GET', url: '/cooldown' })

    expect(limited.statusCode).toBe(402)
    expect(limited.json()).toEqual(LIMITED)
    expect(cooldown.statusCode).toBe(429)
    expect(cooldown.json()).toEqual(COOLDOWN)
  })
})
