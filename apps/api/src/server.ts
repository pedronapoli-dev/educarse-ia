// Must stay first: starts error monitoring before Fastify loads.
import './instrument'
import Fastify from 'fastify'
import cors from '@fastify/cors'
import multipart from '@fastify/multipart'
import rawBody from 'fastify-raw-body'

import { plansRoutes }     from './routes/plans'
import { subjectsRoutes }  from './routes/subjects'
import { exercisesRoutes } from './routes/exercises'
import { webhookRoutes }   from './routes/webhook'
import { skillsRoutes }    from './routes/skills'
import { checkoutRoutes }  from './routes/checkout'
import { accountRoutes }   from './routes/account'
import { authPlugin }      from './plugins/auth'
import { supabaseJwtPlugin } from './plugins/supabase-jwt'
import { rateLimitPlugin } from './plugins/rate-limit'
import { errorHandlerPlugin } from './plugins/error-handler'
import { readPriceIds }    from './lib/price-ids'
import { flushMonitoring, reportServerError } from './lib/monitoring'

const server = Fastify({
  logger: {
    level: process.env.NODE_ENV === 'production' ? 'warn' : 'info',
    transport: process.env.NODE_ENV !== 'production'
      ? { target: 'pino-pretty', options: { colorize: true } }
      : undefined,
  },
})

const requireEnv = (name: string): string => {
  const value = process.env[name]
  if (!value) throw new Error(`Variável de ambiente ${name} não definida`)
  return value
}

async function bootstrap() {
  // Sem todos os Price IDs, o checkout venderia e o webhook liberaria o plano errado
  readPriceIds()

  // Toda falha sai como { error: string } em pt-BR
  await server.register(errorHandlerPlugin)

  await server.register(cors, {
    origin: process.env.FRONTEND_URL ?? 'http://localhost:3000',
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  })

  await server.register(multipart, {
    limits: { fileSize: 10 * 1024 * 1024 },
  })

  // Disponibiliza request.rawBody para rotas com config.rawBody: true
  // (necessário para verificar a assinatura do webhook do Stripe)
  await server.register(rawBody, {
    field: 'rawBody',
    global: false,
    encoding: false,
    runFirst: true,
  })

  // ES256 (novo Supabase) e RS256 (legado), com chaves do JWKS do projeto e aud/iss conferidos
  await server.register(supabaseJwtPlugin, {
    supabaseUrl: requireEnv('SUPABASE_URL'),
    apiKey:      requireEnv('SUPABASE_ANON_KEY'),
  })

  await server.register(rateLimitPlugin)

  await server.register(authPlugin)
  await server.register(plansRoutes,     { prefix: '/api/plans' })
  await server.register(subjectsRoutes,  { prefix: '/api/subjects' })
  await server.register(exercisesRoutes, { prefix: '/api/exercises' })
  await server.register(webhookRoutes,   { prefix: '/api/webhooks' })
  await server.register(skillsRoutes,    { prefix: '/api/skills' })
  await server.register(checkoutRoutes,  { prefix: '/api' })
  await server.register(accountRoutes,   { prefix: '/api' })

  server.get('/health', async () => ({ status: 'ok', ts: new Date().toISOString() }))

  const port = Number(process.env.PORT ?? 3001)
  await server.listen({ port, host: '0.0.0.0' })
  server.log.info(`educar-se-ia API rodando em http://localhost:${port}`)
}

bootstrap().catch(async (err: unknown) => {
  console.error(err)
  reportServerError(err)
  await flushMonitoring()
  process.exit(1)
})