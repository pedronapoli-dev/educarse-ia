// Loaded first by server.ts: Sentry must start before Fastify and the HTTP server load.
import 'dotenv/config'
import { initMonitoring } from './lib/monitoring'

initMonitoring(process.env)
