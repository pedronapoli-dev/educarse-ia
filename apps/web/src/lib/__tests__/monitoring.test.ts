/**
 * Unit tests for apps/web/src/lib/monitoring.ts
 *
 * LGPD: a reported error carries release and environment, never what the student
 * typed, their email or their session. Monitoring is off without a DSN.
 */

import { describe, it, expect } from 'vitest'
import type { ErrorEvent } from '@sentry/nextjs'
import { buildMonitoringOptions, redactEmails, scrubEvent } from '../monitoring'

describe('buildMonitoringOptions', () => {
  it('fica desligado sem DSN (dev local, CI e testes)', () => {
    const options = buildMonitoringOptions({ NODE_ENV: 'development' })
    expect(options.enabled).toBe(false)
    expect(options.environment).toBe('development')
  })

  it('usa o commit e o ambiente da Vercel', () => {
    const options = buildMonitoringOptions({
      NEXT_PUBLIC_SENTRY_DSN:            'https://public@o0.ingest.sentry.io/0',
      NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA: 'abc123',
      NEXT_PUBLIC_VERCEL_ENV:            'preview',
      NODE_ENV:                          'production',
    })
    expect(options.enabled).toBe(true)
    expect(options.release).toBe('abc123')
    expect(options.environment).toBe('preview')
  })

  it('não coleta corpo, cookies, usuário nem variáveis locais', () => {
    const { dataCollection } = buildMonitoringOptions({})
    expect(dataCollection.httpBodies).toEqual([])
    expect(dataCollection.cookies).toBe(false)
    expect(dataCollection.userInfo).toBe(false)
    expect(dataCollection.stackFrameVariables).toBe(false)
  })
})

describe('scrubEvent', () => {
  it('remove usuário, corpo, cookies e query, e mascara e-mails', () => {
    const event: ErrorEvent = {
      type: undefined,
      user: { id: 'u-1', email: 'aluna@example.com' },
      request: {
        url: 'https://www.educarse-ia.com.br/login?email=aluna@example.com',
        data: { resposta: 'texto' }, cookies: { sb: 'token' }, query_string: 'email=aluna@example.com',
      },
      message: 'falhou para aluna@example.com',
      exception: { values: [{ type: 'Error', value: 'User aluna@example.com not found' }] },
      breadcrumbs: [
        { category: 'navigation', data: { from: '/login?email=aluna@example.com', to: '/dashboard?x=1' } },
        { category: 'fetch', data: { url: 'https://api/x?token=abc', method: 'GET' } },
        { category: 'console', level: 'error', message: 'Erro para aluna@example.com',
          data: { arguments: ['Erro', { message: 'aluna@example.com', ementa: 'texto' }], logger: 'console' } },
      ],
    }

    const scrubbed = scrubEvent(event)

    expect(scrubbed.user).toBeUndefined()
    expect(scrubbed.request).toEqual({ url: 'https://www.educarse-ia.com.br/login' })
    expect(scrubbed.exception?.values?.[0]?.value).toBe('User [email] not found')
    expect(scrubbed.breadcrumbs?.[0]?.data).toEqual({ from: '/login', to: '/dashboard' })
    expect(scrubbed.breadcrumbs?.[1]?.data).toEqual({ url: 'https://api/x', method: 'GET' })
    expect(scrubbed.breadcrumbs?.[2]?.data).toEqual({ logger: 'console' })
    expect(scrubbed.breadcrumbs?.[2]?.message).toBe('Erro para [email]')
    expect(JSON.stringify(scrubbed)).not.toContain('aluna@example.com')
  })

  it('mantém texto sem e-mail', () => {
    expect(redactEmails('Plano p-1 não encontrado')).toBe('Plano p-1 não encontrado')
  })
})
