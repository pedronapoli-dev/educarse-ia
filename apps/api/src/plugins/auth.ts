import fp from 'fastify-plugin'
import type { FastifyPluginAsync, FastifyRequest, FastifyReply } from 'fastify'

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: { sub: string }
    user: { sub: string }
  }
}

declare module 'fastify' {
  interface FastifyInstance {
    authenticate: (request: FastifyRequest, reply: FastifyReply) => Promise<void>
  }
}

export const getUserId = (request: FastifyRequest): string => request.user.sub

const UNKNOWN_REASON = 'UNKNOWN'

const failureReason = (error: unknown): string => {
  if (typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string') return error.code
  return UNKNOWN_REASON
}

const authPluginFn: FastifyPluginAsync = async (fastify) => {
  fastify.decorate('authenticate', async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      await request.jwtVerify()
    } catch (error) {
      // Missing, expired or forged tokens are ordinary traffic, not server faults.
      // JWKS outages are logged as errors where the keys are fetched (supabase-jwt.ts).
      request.log.info({ reason: failureReason(error) }, 'Token recusado')
      return reply.status(401).send({ error: 'Não autorizado' })
    }
  })
}

export const authPlugin = fp(authPluginFn)
