import { createPublicKey, type JsonWebKey } from 'node:crypto'
import fp from 'fastify-plugin'
import jwt, { type FastifyJWTOptions } from '@fastify/jwt'
import type { FastifyPluginAsync } from 'fastify'

type SigningAlgorithm = 'ES256' | 'RS256'

interface PublishedKey extends JsonWebKey {
  kid?: string
  alg?: string
}

interface VerificationKey {
  algorithm: SigningAlgorithm
  pem: string
}

// Matches the 2-arg async Secret variant from @fastify/jwt (request, tokenOrHeader)
interface JwtTokenOrHeader {
  header: { alg?: string; kid?: string }
}

export interface SupabaseJwtPluginOptions {
  supabaseUrl: string
  apiKey: string
  /** Injectable for tests; defaults to the global fetch. */
  fetchJwks?: typeof fetch
}

/**
 * Least time between two JWKS fetches. The kid in a token header is chosen by
 * whoever sends it: without this floor, every invented kid would cost a request
 * to Supabase. A key published by a rotation is picked up after at most this long.
 */
export const JWKS_REFRESH_COOLDOWN_MS = 60_000

/** Cached keys are fetched again after this long, so a revoked key stops being accepted. */
const JWKS_MAX_AGE_MS = 10 * 60_000

const SUPABASE_AUDIENCE = 'authenticated'

export type SigningKeyErrorCode = 'JWT_MISSING_KID' | 'JWT_UNKNOWN_KID' | 'JWT_ALGORITHM_MISMATCH'

/** A token whose header does not match any published key. The code is logged as the rejection reason. */
export class SigningKeyError extends Error {
  readonly code: SigningKeyErrorCode

  constructor(code: SigningKeyErrorCode, message: string) {
    super(message)
    this.name = 'SigningKeyError'
    this.code = code
  }
}

const detectAlgorithm = (key: PublishedKey): SigningAlgorithm | null => {
  if (key.kty === 'EC' && key.crv === 'P-256' && (key.alg ?? 'ES256') === 'ES256') return 'ES256'
  if (key.kty === 'RSA' && (key.alg ?? 'RS256') === 'RS256') return 'RS256'
  return null
}

const toVerificationKeys = (keys: PublishedKey[]): Map<string, VerificationKey> => {
  const verificationKeys = new Map<string, VerificationKey>()
  for (const key of keys) {
    const algorithm = detectAlgorithm(key)
    if (!key.kid || !algorithm) continue
    const pem = createPublicKey({ key, format: 'jwk' }).export({ type: 'spki', format: 'pem' }).toString()
    verificationKeys.set(key.kid, { algorithm, pem })
  }
  return verificationKeys
}

const createKeyResolver = ({ jwksUrl, apiKey, fetchJwks }: { jwksUrl: string; apiKey: string; fetchJwks: typeof fetch }) => {
  let verificationKeys = new Map<string, VerificationKey>()
  let lastFetchAt = Number.NEGATIVE_INFINITY
  let pendingRefresh: Promise<void> | null = null

  const refresh = async (): Promise<void> => {
    lastFetchAt = Date.now()
    const response = await fetchJwks(jwksUrl, { headers: { apikey: apiKey } })
    if (!response.ok) throw new Error(`Falha ao buscar JWKS: ${response.status}`)
    const { keys } = await response.json() as { keys: PublishedKey[] }
    verificationKeys = toVerificationKeys(keys)
  }

  // Concurrent requests share one fetch. A failed fetch keeps the keys already known:
  // a Supabase hiccup should not log everyone out, and the next attempt waits for the cooldown.
  const refreshOnce = async (): Promise<void> => {
    pendingRefresh ??= refresh()
      .catch((error: unknown) => {
        console.error('[auth] JWKS indisponível:', error instanceof Error ? error.message : error)
      })
      .finally(() => { pendingRefresh = null })
    await pendingRefresh
  }

  return async (kid: string): Promise<VerificationKey | undefined> => {
    const age = Date.now() - lastFetchAt
    const isStale = age >= JWKS_MAX_AGE_MS
    const isUnknown = !verificationKeys.has(kid)
    if ((isStale || isUnknown) && age >= JWKS_REFRESH_COOLDOWN_MS) await refreshOnce()
    return verificationKeys.get(kid)
  }
}

const supabaseJwtPluginFn: FastifyPluginAsync<SupabaseJwtPluginOptions> = async (fastify, options) => {
  const issuer = `${options.supabaseUrl.replace(/\/+$/, '')}/auth/v1`
  const resolveKey = createKeyResolver({
    jwksUrl:   `${issuer}/.well-known/jwks.json`,
    apiKey:    options.apiKey,
    fetchJwks: options.fetchJwks ?? fetch,
  })

  // Cast is required because TypeScript resolves fast-jwt's 1-arg KeyFetcher first.
  const secret = (async (_request: unknown, token: JwtTokenOrHeader) => {
    const { alg, kid } = token.header
    if (!kid) throw new SigningKeyError('JWT_MISSING_KID', 'Token sem kid')

    const key = await resolveKey(kid)
    if (!key) throw new SigningKeyError('JWT_UNKNOWN_KID', 'Chave de assinatura desconhecida')
    if (key.algorithm !== alg) throw new SigningKeyError('JWT_ALGORITHM_MISMATCH', `Algoritmo ${alg} não corresponde à chave ${kid}`)
    return key.pem
  }) as FastifyJWTOptions['secret']

  await fastify.register(jwt, {
    secret,
    decode: { complete: true },
    verify: {
      algorithms: ['ES256', 'RS256'],
      allowedAud: SUPABASE_AUDIENCE,
      allowedIss: issuer,
    },
  })
}

export const supabaseJwtPlugin = fp(supabaseJwtPluginFn)
