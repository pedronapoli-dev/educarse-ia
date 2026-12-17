import * as Sentry from '@sentry/node'
import type { ErrorEvent, ExhaustiveDataCollection } from '@sentry/node'

// Error monitoring (Sentry). Off without SENTRY_DSN, so local dev, CI and tests send nothing.
//
// LGPD: events carry the stack trace, route, release and environment, never what the
// student sent (ementa text, answers), who they are (email, IP) or their session.

// The SDK collects every category by default. `satisfies ExhaustiveDataCollection` fails the
// build when an SDK update adds a category, so each new one is decided here before it is sent.
export const MONITORING_DATA_COLLECTION = {
  userInfo: false,
  cookies: false,
  httpHeaders: { request: { allow: ['user-agent', 'content-type', 'content-length'] }, response: false },
  httpBodies: [],
  urlQueryParams: false,
  graphQL: { document: false, variables: false },
  genAI: { inputs: false, outputs: false },
  mcp: { inputs: false, outputs: false },
  databaseQueryData: false,
  queues: false,
  stackFrameVariables: false,
  frameContextLines: 5,
} satisfies ExhaustiveDataCollection

const EMAIL_PATTERN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g
const REDACTED_EMAIL = '[email]'

export const redactEmails = (text: string): string => text.replace(EMAIL_PATTERN, REDACTED_EMAIL)

// Last line of defense, after dataCollection: an email can still reach an error message
// (e.g. one that a library builds from its input).
export const scrubEvent = (event: ErrorEvent): ErrorEvent => {
  delete event.user
  if (event.request) {
    delete event.request.data
    delete event.request.cookies
    delete event.request.query_string
  }
  if (event.message) event.message = redactEmails(event.message)
  for (const exception of event.exception?.values ?? []) {
    if (exception.value) exception.value = redactEmails(exception.value)
  }
  for (const breadcrumb of event.breadcrumbs ?? []) {
    if (breadcrumb.message) breadcrumb.message = redactEmails(breadcrumb.message)
    // console.* breadcrumbs keep the raw arguments, which can be any object. The message
    // already holds them as text, redacted above.
    if (breadcrumb.data) delete breadcrumb.data.arguments
  }
  return event
}

type MonitoringEnv = Readonly<Record<string, string | undefined>>

// Railway sets RAILWAY_GIT_COMMIT_SHA and RAILWAY_ENVIRONMENT_NAME at runtime.
export const resolveRelease = (env: MonitoringEnv): string | undefined =>
  env.SENTRY_RELEASE || env.RAILWAY_GIT_COMMIT_SHA || undefined

export const resolveEnvironment = (env: MonitoringEnv): string =>
  env.SENTRY_ENVIRONMENT || env.RAILWAY_ENVIRONMENT_NAME || env.NODE_ENV || 'development'

export const initMonitoring = (env: MonitoringEnv): boolean => {
  const dsn = env.SENTRY_DSN
  if (!dsn) return false

  Sentry.init({
    dsn,
    release:        resolveRelease(env),
    environment:    resolveEnvironment(env),
    dataCollection: MONITORING_DATA_COLLECTION,
    // Errors only: no performance tracing.
    tracesSampleRate: 0,
    integrations: [
      // The error handler reports 5xx itself (reportServerError), with the status it decided.
      Sentry.fastifyIntegration({ shouldHandleError: () => false }),
    ],
    beforeSend: scrubEvent,
  })
  return true
}

// No-op when monitoring is off: Sentry drops events without an initialized client.
export const reportServerError = (error: unknown): void => {
  Sentry.captureException(error)
}

// Sends what is queued before the process exits (bootstrap failure).
export const flushMonitoring = async (timeoutMs = 2000): Promise<void> => {
  await Sentry.flush(timeoutMs)
}
