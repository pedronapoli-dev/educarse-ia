import * as Sentry from '@sentry/nextjs'
import { buildMonitoringOptions, MONITORING_TUNNEL_PATH } from './lib/monitoring'

// Next.js inlines NEXT_PUBLIC_* only where they are read literally, so each one is named here.
Sentry.init({
  ...buildMonitoringOptions({
    NEXT_PUBLIC_SENTRY_DSN:            process.env.NEXT_PUBLIC_SENTRY_DSN,
    NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA: process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA,
    NEXT_PUBLIC_VERCEL_ENV:            process.env.NEXT_PUBLIC_VERCEL_ENV,
    NODE_ENV:                          process.env.NODE_ENV,
  }),
  tunnel: MONITORING_TUNNEL_PATH,
})

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart
