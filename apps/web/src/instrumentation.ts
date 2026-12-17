import * as Sentry from '@sentry/nextjs'
import { buildMonitoringOptions } from './lib/monitoring'

export const register = async (): Promise<void> => {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return
  Sentry.init(buildMonitoringOptions({
    NEXT_PUBLIC_SENTRY_DSN:            process.env.NEXT_PUBLIC_SENTRY_DSN,
    NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA: process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA,
    NEXT_PUBLIC_VERCEL_ENV:            process.env.NEXT_PUBLIC_VERCEL_ENV,
    NODE_ENV:                          process.env.NODE_ENV,
  }))
}

// Errors thrown while rendering server components, route handlers and the proxy.
export const onRequestError = Sentry.captureRequestError
