/**
 * Unit tests for apps/api/src/plugins/supabase-jwt.ts
 *
 * Tokens reais assinados com chaves geradas aqui; só o fetch do JWKS é falso.
 * Cobre: aceitação de token válido, recusa por kid desconhecido sem fallback,
 * limite de buscas ao JWKS por kids inventados, rotação de chaves e aud/iss.
 */

import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { generateKeyPairSync, randomUUID, sign, type KeyObject } from 'crypto'
import { authPlugin, getUserId } from '../auth'
import { supabaseJwtPlugin, JWKS_REFRESH_COOLDOWN_MS } from '../supabase-jwt'

const SUPABASE_URL = 'https://project-ref.supabase.co'
const ISSUER = `${SUPABASE_URL}/auth/v1`

interface SigningKey {
  kid: string
  privateKey: KeyObject
  jwk: Record<string, unknown>
}

const createSigningKey = (): SigningKey => {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const kid = randomUUID()
  return { kid, privateKey, jwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'ES256', use: 'sig' } }
}

const signToken = (key: SigningKey, claims: Record<string, unknown> = {}, header: Record<string, unknown> = {}) => {
  const nowSeconds = Math.floor(Date.now() / 1000)
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')
  const signingInput = [
    encode({ alg: 'ES256', typ: 'JWT', kid: key.kid, ...header }),
    encode({ sub: 'user-1', aud: 'authenticated', iss: ISSUER, iat: nowSeconds, exp: nowSeconds + 3600, ...claims }),
  ].join('.')
  const signature = sign('sha256', Buffer.from(signingInput), { key: key.privateKey, dsaEncoding: 'ieee-p1363' })
  return `${signingInput}.${signature.toString('base64url')}`
}

interface LogLine {
  level: number
  msg: string
  reason?: string
}

const PINO_INFO = 30
const PINO_ERROR = 50

describe('supabaseJwtPlugin', () => {
  let app: FastifyInstance
  let publishedKeys: SigningKey[]
  let fetchJwks: Mock<typeof fetch>
  let consoleError: Mock<typeof console.error>
  let logLines: LogLine[]

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    logLines = []
    publishedKeys = [createSigningKey()]
    fetchJwks = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ keys: publishedKeys.map(key => key.jwk) })))

    app = Fastify({
      logger: { level: 'debug', stream: { write: (line: string) => { logLines.push(JSON.parse(line) as LogLine) } } },
    })
    await app.register(supabaseJwtPlugin, { supabaseUrl: SUPABASE_URL, apiKey: 'anon-key', fetchJwks })
    await app.register(authPlugin)
    app.get('/me', { preHandler: [app.authenticate] }, async request => ({ userId: getUserId(request) }))
    await app.ready()
  })

  afterEach(async () => {
    await app.close()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  const callWith = (token: string) => app.inject({ method: 'GET', url: '/me', headers: { authorization: `Bearer ${token}` } })

  it('aceita um token assinado por uma chave publicada', async () => {
    const response = await callWith(signToken(publishedKeys[0]))

    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ userId: 'user-1' })
    expect(fetchJwks).toHaveBeenCalledWith(`${ISSUER}/.well-known/jwks.json`, { headers: { apikey: 'anon-key' } })
  })

  it('busca o JWKS uma vez para vários tokens da mesma chave', async () => {
    await callWith(signToken(publishedKeys[0]))
    await callWith(signToken(publishedKeys[0]))

    expect(fetchJwks).toHaveBeenCalledTimes(1)
  })

  it('recusa um kid desconhecido sem cair na primeira chave publicada', async () => {
    const forged = { ...createSigningKey(), kid: 'kid-inventado' }

    expect((await callWith(signToken(forged))).statusCode).toBe(401)
  })

  it('recusa um token sem kid', async () => {
    const token = signToken(publishedKeys[0], {}, { kid: undefined })

    expect((await callWith(token)).statusCode).toBe(401)
  })

  it('não busca o JWKS de novo para cada kid inventado', async () => {
    await callWith(signToken(publishedKeys[0]))

    for (let attempt = 0; attempt < 20; attempt++) {
      await callWith(signToken({ ...publishedKeys[0], kid: `kid-${attempt}` }))
    }

    expect(fetchJwks).toHaveBeenCalledTimes(1)
  })

  it('aceita uma chave nova publicada na rotação, passado o intervalo mínimo entre buscas', async () => {
    await callWith(signToken(publishedKeys[0]))
    const rotated = createSigningKey()
    publishedKeys.push(rotated)

    vi.setSystemTime(Date.now() + JWKS_REFRESH_COOLDOWN_MS)

    expect((await callWith(signToken(rotated))).statusCode).toBe(200)
    expect(fetchJwks).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['aud', { aud: 'anon' }],
    ['iss', { iss: 'https://outro-projeto.supabase.co/auth/v1' }],
  ])('recusa um token com %s de outro destino', async (_claim, claims) => {
    expect((await callWith(signToken(publishedKeys[0], claims))).statusCode).toBe(401)
  })

  it('recusa um token expirado', async () => {
    const pastSeconds = Math.floor(Date.now() / 1000) - 7200

    expect((await callWith(signToken(publishedKeys[0], { iat: pastSeconds, exp: pastSeconds + 3600 }))).statusCode).toBe(401)
  })

  it('recusa quando o JWKS está fora do ar', async () => {
    fetchJwks.mockResolvedValueOnce(new Response('indisponível', { status: 503 }))

    expect((await callWith(signToken(publishedKeys[0]))).statusCode).toBe(401)
  })

  describe('log de tokens recusados', () => {
    const authFailureLines = () => logLines.filter(line => line.msg === 'Token recusado')

    const expectInfoLog = (reason: string) => {
      expect(authFailureLines()).toEqual([expect.objectContaining({ level: PINO_INFO, reason })])
      expect(logLines.filter(line => line.level >= PINO_ERROR)).toEqual([])
      expect(consoleError).not.toHaveBeenCalled()
    }

    it('registra token expirado como info, com o motivo', async () => {
      const pastSeconds = Math.floor(Date.now() / 1000) - 7200
      await callWith(signToken(publishedKeys[0], { iat: pastSeconds, exp: pastSeconds + 3600 }))

      expectInfoLog('FST_JWT_AUTHORIZATION_TOKEN_EXPIRED')
    })

    it('registra pedido sem Authorization como info, com o motivo', async () => {
      await app.inject({ method: 'GET', url: '/me' })

      expectInfoLog('FST_JWT_NO_AUTHORIZATION_IN_HEADER')
    })

    it('registra kid desconhecido como info, com o motivo', async () => {
      await callWith(signToken(createSigningKey()))

      expectInfoLog('JWT_UNKNOWN_KID')
    })

    it('registra token sem kid como info, com o motivo', async () => {
      await callWith(signToken(publishedKeys[0], {}, { kid: undefined }))

      expectInfoLog('JWT_MISSING_KID')
    })

    it('mantém a falha ao buscar o JWKS como erro', async () => {
      fetchJwks.mockResolvedValueOnce(new Response('indisponível', { status: 503 }))
      await callWith(signToken(publishedKeys[0]))

      expect(consoleError).toHaveBeenCalledWith('[auth] JWKS indisponível:', expect.stringContaining('503'))
    })
  })
})
