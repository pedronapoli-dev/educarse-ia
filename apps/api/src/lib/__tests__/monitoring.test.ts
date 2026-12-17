/**
 * Tests for error monitoring (apps/api/src/lib/monitoring.ts).
 *
 * LGPD: a reported error carries release and environment, never the request body,
 * the student's email or their session.
 */

import { afterEach, describe, expect, it } from 'vitest'
import * as Sentry from '@sentry/node'
import type { ErrorEvent } from '@sentry/node'
import Fastify from 'fastify'
import {
  initMonitoring, redactEmails, reportServerError, resolveEnvironment, resolveRelease, scrubEvent,
} from '../monitoring'
import { errorHandlerPlugin } from '../../plugins/error-handler'

const TEST_DSN = 'https://public@o0.ingest.sentry.io/0'

afterEach(async () => {
  await Sentry.close()
})

describe('initMonitoring', () => {
  it('stays off without SENTRY_DSN (local dev, CI, tests)', () => {
    expect(initMonitoring({ NODE_ENV: 'production' })).toBe(false)
    expect(Sentry.isInitialized()).toBe(false)
  })
})

describe('release and environment', () => {
  it('uses the Railway commit and environment', () => {
    const env = { RAILWAY_GIT_COMMIT_SHA: 'abc123', RAILWAY_ENVIRONMENT_NAME: 'production', NODE_ENV: 'production' }
    expect(resolveRelease(env)).toBe('abc123')
    expect(resolveEnvironment(env)).toBe('production')
  })

  it('prefers explicit SENTRY_* values and falls back to NODE_ENV', () => {
    expect(resolveRelease({ SENTRY_RELEASE: 'r1', RAILWAY_GIT_COMMIT_SHA: 'abc' })).toBe('r1')
    expect(resolveRelease({})).toBeUndefined()
    expect(resolveEnvironment({ SENTRY_ENVIRONMENT: 'staging', NODE_ENV: 'production' })).toBe('staging')
    expect(resolveEnvironment({ NODE_ENV: 'test' })).toBe('test')
  })
})

describe('scrubEvent', () => {
  it('drops user, body, cookies and query string, and redacts emails', () => {
    const event: ErrorEvent = {
      type: undefined,
      user: { id: 'u-1', email: 'aluna@example.com', ip_address: '10.0.0.1' },
      request: { url: 'https://api/x', method: 'POST', data: { ementa: 'texto' }, cookies: { sb: 'token' }, query_string: 'email=a@b.co' },
      message: 'falhou para aluna@example.com',
      exception: { values: [{ type: 'Error', value: 'User aluna@example.com not found' }] },
      breadcrumbs: [
        { message: 'login aluna@example.com' },
        { category: 'console', message: 'falhou', data: { arguments: [{ email: 'aluna@example.com' }], logger: 'console' } },
      ],
    }

    const scrubbed = scrubEvent(event)

    expect(scrubbed.user).toBeUndefined()
    expect(scrubbed.request).toEqual({ url: 'https://api/x', method: 'POST' })
    expect(JSON.stringify(scrubbed)).not.toContain('aluna@example.com')
    expect(scrubbed.exception?.values?.[0]?.value).toBe('User [email] not found')
    expect(scrubbed.breadcrumbs?.[1]?.data).toEqual({ logger: 'console' })
  })

  it('leaves text without emails untouched', () => {
    expect(redactEmails('Plano p-1 não encontrado')).toBe('Plano p-1 não encontrado')
  })
})

describe('a 500 reported through the real SDK', () => {
  it('carries release and environment but not the body, email or auth header', async () => {
    // Built at runtime: the event also carries source lines around each stack frame,
    // and a literal here would show up in them.
    const email = ['aluna', 'example.com'].join('@')
    const ementa = ['Ementa', 'secreta de Cálculo I'].join(' ')
    const token = crypto.randomUUID()
    const cookie = crypto.randomUUID()
    const sent: string[] = []
    initMonitoring({ SENTRY_DSN: TEST_DSN, SENTRY_RELEASE: 'test-sha', SENTRY_ENVIRONMENT: 'test' })
    // Capture what would go over the wire instead of sending it.
    Sentry.getClient()?.on('beforeEnvelope', (envelope) => { sent.push(JSON.stringify(envelope)) })

    const app = Fastify({ logger: false })
    await app.register(errorHandlerPlugin)
    app.post('/plans', async () => { throw new Error(`falha ao salvar plano de ${email}`) })
    await app.ready()

    const response = await app.inject({
      method: 'POST', url: `/plans?email=${email}`,
      headers: { authorization: `Bearer ${token}`, cookie: `sb=${cookie}` },
      payload: { ementa, email },
    })
    await Sentry.flush(1000)
    await app.close()

    expect(response.statusCode).toBe(500)
    const wire = sent.join('\n')
    expect(wire).toContain('falha ao salvar plano de [email]')
    expect(wire).toContain('"release":"test-sha"')
    expect(wire).toContain('"environment":"test"')
    for (const secret of [email, ementa, token, cookie]) {
      expect(wire).not.toContain(secret)
    }
  })

  it('is a no-op while monitoring is off', () => {
    expect(() => reportServerError(new Error('x'))).not.toThrow()
  })
})
