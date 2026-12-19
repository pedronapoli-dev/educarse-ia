import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const exchangeCodeForSession = vi.fn()

vi.mock('@/lib/supabase-route', () => ({
  createSupabaseRouteHandlerClient: async () => ({ auth: { exchangeCodeForSession } }),
}))

import { GET as confirmEmail } from '../callback/route'
import { GET as recoverPassword } from '../recovery/route'

const ORIGIN = 'https://app.example.com'
const requestFor = (path: string) => new NextRequest(`${ORIGIN}${path}`)

describe('auth email routes', () => {
  beforeEach(() => {
    exchangeCodeForSession.mockReset()
    exchangeCodeForSession.mockResolvedValue({ error: null })
  })

  it('sends the student to the dashboard after confirming the email', async () => {
    const response = await confirmEmail(requestFor('/auth/callback?code=abc'))

    expect(exchangeCodeForSession).toHaveBeenCalledWith('abc')
    expect(response.headers.get('location')).toBe(`${ORIGIN}/dashboard`)
  })

  it('still honors next on confirmation links already sent', async () => {
    const response = await confirmEmail(requestFor('/auth/callback?code=abc&next=/planos'))

    expect(response.headers.get('location')).toBe(`${ORIGIN}/planos`)
  })

  it('ignores a next that leaves the site', async () => {
    const response = await confirmEmail(requestFor('/auth/callback?code=abc&next=//evil.com'))

    expect(response.headers.get('location')).toBe(`${ORIGIN}/dashboard`)
  })

  it('opens the new-password page from the reset link', async () => {
    const response = await recoverPassword(requestFor('/auth/recovery?code=abc'))

    expect(exchangeCodeForSession).toHaveBeenCalledWith('abc')
    expect(response.headers.get('location')).toBe(`${ORIGIN}/auth/reset-password`)
  })

  it.each([
    ['confirmation', confirmEmail, '/auth/callback'],
    ['recovery', recoverPassword, '/auth/recovery'],
  ])('goes back to login when the %s link has no code', async (_name, handler, path) => {
    const response = await handler(requestFor(path))

    expect(exchangeCodeForSession).not.toHaveBeenCalled()
    expect(response.headers.get('location')).toBe(`${ORIGIN}/login?error=auth_callback_failed`)
  })

  it('goes back to login when the code is rejected', async () => {
    exchangeCodeForSession.mockResolvedValue({ error: new Error('expired') })

    const response = await recoverPassword(requestFor('/auth/recovery?code=old'))

    expect(response.headers.get('location')).toBe(`${ORIGIN}/login?error=auth_callback_failed`)
  })
})
