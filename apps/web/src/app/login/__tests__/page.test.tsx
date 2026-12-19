import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

const { mockPush, mockSignIn, mockSignUp, mockResetPassword } = vi.hoisted(() => ({
  mockPush: vi.fn(), mockSignIn: vi.fn(), mockSignUp: vi.fn(), mockResetPassword: vi.fn(),
}))

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mockPush, refresh: vi.fn() }) }))
vi.mock('@/lib/supabase', () => ({ createClient: () => ({
    auth: { signInWithPassword: mockSignIn, signUp: mockSignUp, resetPasswordForEmail: mockResetPassword },
  }),
}))

import LoginPage from '../page'

const signInFrom = async (search: string) => {
  window.history.pushState({}, '', `/login${search}`)
  render(<LoginPage />)
  fireEvent.change(screen.getByLabelText(/^email$/i), { target: { value: 'aluno@exemplo.com' } })
  fireEvent.change(screen.getByLabelText(/^senha$/i), { target: { value: 'segredo123' } })
  fireEvent.submit(screen.getByLabelText(/^senha$/i).closest('form')!)
  await waitFor(() => expect(mockPush).toHaveBeenCalled())
}

beforeEach(() => {
  vi.clearAllMocks()
  mockSignIn.mockResolvedValue({ error: null })
  mockSignUp.mockResolvedValue({ data: { session: null }, error: null })
  mockResetPassword.mockResolvedValue({ error: null })
})

afterEach(() => { window.history.pushState({}, '', '/') })

describe('LoginPage', () => {
  it('volta para a página de onde a sessão expirou', async () => {
    await signInFrom(`?next=${encodeURIComponent('/plan/abc?week=2')}`)
    expect(mockPush).toHaveBeenCalledWith('/plan/abc?week=2')
  })

  it.each([['//evil.example'], ['https://evil.example/x'], ['']])('ignora um next inseguro (%s) e vai ao dashboard', async (next) => {
    await signInFrom(next ? `?next=${encodeURIComponent(next)}` : '')
    expect(mockPush).toHaveBeenCalledWith('/dashboard')
  })

  // Supabase only honors a redirect URL that is on its allow-list, and a query string made it
  // fall back to the Site URL, so the links in emails must not carry one.
  it('pede o link de confirmação sem query string', async () => {
    render(<LoginPage />)
    fireEvent.click(screen.getByRole('button', { name: /^criar conta$/i }))
    fireEvent.change(screen.getByLabelText(/^email$/i), { target: { value: 'aluno@exemplo.com' } })
    fireEvent.change(screen.getByLabelText(/^senha$/i), { target: { value: 'segredo123' } })
    fireEvent.submit(screen.getByLabelText(/^senha$/i).closest('form')!)

    await waitFor(() => expect(mockSignUp).toHaveBeenCalled())
    const { options } = mockSignUp.mock.calls[0][0]
    expect(options.emailRedirectTo).toBe(`${window.location.origin}/auth/callback`)
  })

  it('pede o link de redefinição sem query string', async () => {
    render(<LoginPage />)
    fireEvent.click(screen.getByRole('button', { name: /esqueci minha senha/i }))
    fireEvent.change(screen.getByLabelText(/^email$/i), { target: { value: 'aluno@exemplo.com' } })
    fireEvent.submit(screen.getByLabelText(/^email$/i).closest('form')!)

    await waitFor(() => expect(mockResetPassword).toHaveBeenCalled())
    const [, options] = mockResetPassword.mock.calls[0]
    expect(options.redirectTo).toBe(`${window.location.origin}/auth/recovery`)
  })
})
