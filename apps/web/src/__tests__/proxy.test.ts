/**
 * Unit tests for apps/web/src/proxy.ts
 *
 * Each page request gets a fresh nonce. The CSP goes on the response (for the
 * browser) and on the request (Next.js reads the nonce from it while rendering
 * and puts it on its own scripts). Auth redirects still work.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const { mockGetSession } = vi.hoisted(() => ({ mockGetSession: vi.fn() }))

vi.mock('../lib/supabase-server', () => ({
  createSupabaseMiddlewareClient: () => ({ auth: { getSession: mockGetSession } }),
}))

import { config, proxy } from '../proxy'

const nonceOf = (policy: string | null): string | undefined => policy?.match(/'nonce-([^']+)'/)?.[1]

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:54321')
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost:3001')
  mockGetSession.mockResolvedValue({ data: { session: null } })
})

describe('proxy', () => {
  it('envia a CSP com nonce na resposta e repassa a mesma política para a renderização', async () => {
    const response = await proxy(new NextRequest('http://localhost:3000/termos'))

    const policy = response.headers.get('Content-Security-Policy')
    expect(nonceOf(policy)).toBeDefined()
    // NextResponse.next({ request: { headers } }) marca os cabeçalhos repassados à renderização
    expect(response.headers.get('x-middleware-request-content-security-policy')).toBe(policy)
  })

  it('gera um nonce novo a cada requisição', async () => {
    const first = await proxy(new NextRequest('http://localhost:3000/termos'))
    const second = await proxy(new NextRequest('http://localhost:3000/termos'))
    expect(nonceOf(first.headers.get('Content-Security-Policy')))
      .not.toBe(nonceOf(second.headers.get('Content-Security-Policy')))
  })

  it('redireciona para /login quem não tem sessão numa página protegida, guardando a página', async () => {
    const response = await proxy(new NextRequest('http://localhost:3000/plan/abc?week=2'))
    expect(response.status).toBe(307)
    expect(response.headers.get('location'))
      .toBe(`http://localhost:3000/login?next=${encodeURIComponent('/plan/abc?week=2')}`)
  })

  it('redireciona para /dashboard quem já tem sessão e abre /login', async () => {
    mockGetSession.mockResolvedValueOnce({ data: { session: { user: { id: 'u1' } } } })
    const response = await proxy(new NextRequest('http://localhost:3000/login'))
    expect(response.headers.get('location')).toBe('http://localhost:3000/dashboard')
  })

  it('leva quem já tem sessão ao next seguro de /login', async () => {
    mockGetSession.mockResolvedValueOnce({ data: { session: { user: { id: 'u1' } } } })
    const response = await proxy(new NextRequest(`http://localhost:3000/login?next=${encodeURIComponent('/plan/abc')}`))
    expect(response.headers.get('location')).toBe('http://localhost:3000/plan/abc')
  })

  it('ignora um next de outro site em /login', async () => {
    mockGetSession.mockResolvedValueOnce({ data: { session: { user: { id: 'u1' } } } })
    const response = await proxy(new NextRequest(`http://localhost:3000/login?next=${encodeURIComponent('//evil.example')}`))
    expect(response.headers.get('location')).toBe('http://localhost:3000/dashboard')
  })

  it('não passa pelo túnel de monitoramento nem pelas rotas de API e auth', () => {
    const [matcher] = config.matcher
    const matches = (path: string): boolean => new RegExp(`^${matcher}$`).test(path)
    expect(matches('/monitoring')).toBe(false)
    expect(matches('/api/plans')).toBe(false)
    expect(matches('/dashboard')).toBe(true)
  })
})
