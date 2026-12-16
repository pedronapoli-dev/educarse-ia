import { isIP } from 'node:net'
import fp from 'fastify-plugin'
import rateLimit from '@fastify/rate-limit'
import type { FastifyPluginAsync, FastifyRequest } from 'fastify'
import { PublicError } from '../lib/public-error'

// Railway sets this variable in every deployment. Elsewhere there is no edge
// overwriting X-Real-IP, so a client could forge it.
const isBehindRailwayEdge = (): boolean => Boolean(process.env.RAILWAY_ENVIRONMENT_ID)

/**
 * The socket address is a Railway proxy node, shared by many clients. X-Real-IP
 * is the client address Railway documents. `trustProxy` is not an option: it
 * reads X-Forwarded-For, whose number of hops Railway does not guarantee.
 */
const getClientAddress = (request: FastifyRequest): string => {
  const realIp = request.headers['x-real-ip']
  if (isBehindRailwayEdge() && typeof realIp === 'string' && isIP(realIp)) return realIp
  return request.ip
}

const rateLimitPluginFn: FastifyPluginAsync = async (fastify) => {
  await fastify.register(rateLimit, {
    max: 60,
    timeWindow: '1 minute',
    keyGenerator: getClientAddress,
    // Lançado pelo plugin e respondido pelo error handler como { error }
    errorResponseBuilder: (_request, context) => new PublicError(
      context.statusCode,
      'Muitas requisições em pouco tempo. Aguarde um minuto e tente de novo.',
    ),
  })
}

export const rateLimitPlugin = fp(rateLimitPluginFn)
