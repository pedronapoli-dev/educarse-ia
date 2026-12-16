/**
 * Unit tests for apps/web/src/lib/security-headers.ts
 *
 * The CSP is nonce-based: scripts run only with the per-request nonce (plus what
 * they load, via 'strict-dynamic'), never as inline 'unsafe-inline'. The static
 * headers go on every response through next.config.
 */

import { describe, it, expect } from 'vitest'
import { buildContentSecurityPolicy, createNonce, STATIC_SECURITY_HEADERS } from '../security-headers'

const directives = (policy: string): Map<string, string[]> =>
  new Map(policy.split(';').map(part => part.trim()).filter(Boolean).map(part => {
    const [name, ...values] = part.split(/\s+/)
    return [name, values]
  }))

const productionPolicy = buildContentSecurityPolicy({
  nonce:         'abc123',
  isDevelopment: false,
  supabaseUrl:   'https://project.supabase.co',
  apiUrl:        'https://api.educarse-ia.com.br/',
})

describe('buildContentSecurityPolicy', () => {
  it('libera scripts só com o nonce da requisição, sem unsafe-inline nem unsafe-eval', () => {
    const scriptSrc = directives(productionPolicy).get('script-src')
    expect(scriptSrc).toEqual(expect.arrayContaining(["'self'", "'nonce-abc123'", "'strict-dynamic'"]))
    expect(scriptSrc).not.toContain("'unsafe-inline'")
    expect(scriptSrc).not.toContain("'unsafe-eval'")
  })

  it('impede o site de ser embutido em iframes e bloqueia plugins e troca de base', () => {
    const policy = directives(productionPolicy)
    expect(policy.get('frame-ancestors')).toEqual(["'none'"])
    expect(policy.get('object-src')).toEqual(["'none'"])
    expect(policy.get('base-uri')).toEqual(["'self'"])
    expect(policy.get('form-action')).toEqual(["'self'"])
    expect(policy.get('default-src')).toEqual(["'self'"])
  })

  it('permite conexões só com o próprio site, o Supabase e a API (pela origem)', () => {
    expect(directives(productionPolicy).get('connect-src')).toEqual([
      "'self'", 'https://project.supabase.co', 'https://api.educarse-ia.com.br',
    ])
  })

  it('permite o script e o iframe do Turnstile (CAPTCHA do login)', () => {
    const policy = directives(productionPolicy)
    expect(policy.get('script-src')).toContain('https://challenges.cloudflare.com')
    expect(policy.get('frame-src')).toEqual(['https://challenges.cloudflare.com'])
  })

  it('força HTTPS em produção', () => {
    expect(directives(productionPolicy).has('upgrade-insecure-requests')).toBe(true)
  })

  it('em desenvolvimento permite eval (exigido pelo React) e não força HTTPS', () => {
    const policy = directives(buildContentSecurityPolicy({
      nonce: 'dev', isDevelopment: true, supabaseUrl: 'http://127.0.0.1:54321', apiUrl: 'http://localhost:3001',
    }))
    expect(policy.get('script-src')).toContain("'unsafe-eval'")
    expect(policy.has('upgrade-insecure-requests')).toBe(false)
    expect(policy.get('connect-src')).toEqual(["'self'", 'http://127.0.0.1:54321', 'http://localhost:3001'])
  })
})

describe('createNonce', () => {
  it('gera um valor base64 diferente a cada chamada', () => {
    const first = createNonce()
    const second = createNonce()
    expect(first).toMatch(/^[A-Za-z0-9+/]+=*$/)
    expect(first).not.toBe(second)
  })
})

describe('STATIC_SECURITY_HEADERS', () => {
  const headers = new Map(STATIC_SECURITY_HEADERS.map(({ key, value }) => [key, value]))

  it.each([
    ['Strict-Transport-Security', 'max-age=63072000; includeSubDomains'],
    ['X-Content-Type-Options',    'nosniff'],
    ['X-Frame-Options',           'DENY'],
    ['Referrer-Policy',           'strict-origin-when-cross-origin'],
  ])('envia %s', (key, value) => {
    expect(headers.get(key)).toBe(value)
  })

  it('desliga câmera, microfone e geolocalização', () => {
    expect(headers.get('Permissions-Policy')).toBe('camera=(), microphone=(), geolocation=(), browsing-topics=()')
  })
})
