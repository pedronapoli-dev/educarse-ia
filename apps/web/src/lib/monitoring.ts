import type { BrowserOptions, ErrorEvent, ExhaustiveDataCollection } from '@sentry/nextjs'

// Error monitoring (Sentry) for the web app. Off without NEXT_PUBLIC_SENTRY_DSN, so local dev,
// CI and tests send nothing. Mirrors apps/api/src/lib/monitoring.ts.
//
// LGPD: events carry the stack trace, page, release and environment, never what the student
// typed (ementa text, answers), who they are (email, IP) or their session. No session replay.

// Browser errors go to this same-origin route (app/monitoring/route.ts), which forwards them to
// Sentry: the CSP needs no Sentry host, and ad blockers do not drop the events.
export const MONITORING_TUNNEL_PATH = '/monitoring'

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

// Navigation (from, to) and fetch/xhr (url) breadcrumbs.
const URL_BREADCRUMB_KEYS = ['url', 'from', 'to'] as const

const stripQuery = (url: string): string => url.split(/[?#]/)[0] ?? url

// Last line of defense, after dataCollection: an email can still reach an error message, and a
// page URL can carry one in its query (e.g. a Supabase auth redirect).
export const scrubEvent = (event: ErrorEvent): ErrorEvent => {
  delete event.user
  if (event.request) {
    delete event.request.data
    delete event.request.cookies
    delete event.request.query_string
    if (event.request.url) event.request.url = stripQuery(event.request.url)
  }
  if (event.message) event.message = redactEmails(event.message)
  for (const exception of event.exception?.values ?? []) {
    if (exception.value) exception.value = redactEmails(exception.value)
  }
  for (const breadcrumb of event.breadcrumbs ?? []) {
    if (breadcrumb.message) breadcrumb.message = redactEmails(breadcrumb.message)
    // console.* breadcrumbs keep the raw arguments, which can be any object (an error with an
    // email, a form state). The message already holds them as text, redacted above.
    if (breadcrumb.data) delete breadcrumb.data.arguments
    const data = breadcrumb.data
    for (const key of URL_BREADCRUMB_KEYS) {
      const value = data?.[key]
      if (data && typeof value === 'string') data[key] = stripQuery(value)
    }
  }
  return event
}

export interface MonitoringEnv {
  NEXT_PUBLIC_SENTRY_DSN?:            string
  NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA?: string
  NEXT_PUBLIC_VERCEL_ENV?:            string
  NODE_ENV?:                          string
}

// Options shared by the browser and the server runtime. Vercel exposes the commit and the
// environment (production / preview) to the build as NEXT_PUBLIC_VERCEL_*.
export const buildMonitoringOptions = (env: MonitoringEnv) => ({
  dsn:            env.NEXT_PUBLIC_SENTRY_DSN,
  enabled:        Boolean(env.NEXT_PUBLIC_SENTRY_DSN),
  release:        env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA || undefined,
  environment:    env.NEXT_PUBLIC_VERCEL_ENV || env.NODE_ENV || 'development',
  dataCollection: MONITORING_DATA_COLLECTION,
  // Errors only: no performance tracing, no session replay.
  tracesSampleRate: 0,
  beforeSend:     scrubEvent,
}) satisfies BrowserOptions
