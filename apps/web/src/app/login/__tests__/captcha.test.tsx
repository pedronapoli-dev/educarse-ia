/**
 * With a Turnstile site key set, Supabase Auth requires a captcha token on
 * sign-in, sign-up and password reset. Tokens are single-use, so every attempt
 * needs a fresh one from the widget.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

const { mockSignIn, mockSignUp, mockReset, widgetMounts } = vi.hoisted(() => ({
  mockSignIn:   vi.fn(),
  mockSignUp:   vi.fn(),
  mockReset:    vi.fn(),
  widgetMounts: { count: 0 },
}))

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }))
vi.mock('@/lib/supabase', () => ({
  createClient: () => ({
    auth: { signInWithPassword: mockSignIn, signUp: mockSignUp, resetPasswordForEmail: mockReset },
  }),
}))
// Each mount of the fake widget hands out a new token, as a fresh Turnstile challenge would.
vi.mock('@/components/TurnstileWidget', async () => {
  const { useEffect } = await import('react')
  const FakeTurnstileWidget = ({ siteKey, onToken }: { siteKey: string; onToken: (token: string | null) => void }) => {
    useEffect(() => {
      widgetMounts.count += 1
      onToken(`token-${widgetMounts.count}`)
    }, [onToken])
    return <div data-testid="turnstile" data-site-key={siteKey} />
  }
  return { TurnstileWidget: FakeTurnstileWidget }
})

import LoginPage from '../page'

const fillAndSubmit = () => {
  fireEvent.change(screen.getByLabelText(/^email$/i), { target: { value: 'aluno@exemplo.com' } })
  const password = screen.queryByLabelText(/^senha$/i)
  if (password) fireEvent.change(password, { target: { value: 'segredo123' } })
  fireEvent.submit(screen.getByLabelText(/^email$/i).closest('form')!)
}

beforeEach(() => {
  vi.clearAllMocks()
  widgetMounts.count = 0
  vi.stubEnv('NEXT_PUBLIC_TURNSTILE_SITE_KEY', 'site-key-test')
  mockSignIn.mockResolvedValue({ error: null })
  mockSignUp.mockResolvedValue({ data: { session: null }, error: null })
  mockReset.mockResolvedValue({ error: null })
})

afterEach(() => { vi.unstubAllEnvs() })

describe('LoginPage com CAPTCHA', () => {
  it('mostra o widget com a site key', () => {
    render(<LoginPage />)
    expect(screen.getByTestId('turnstile')).toHaveAttribute('data-site-key', 'site-key-test')
  })

  it('envia o token ao entrar', async () => {
    render(<LoginPage />)
    fillAndSubmit()
    await waitFor(() => expect(mockSignIn).toHaveBeenCalledWith({
      email: 'aluno@exemplo.com', password: 'segredo123', options: { captchaToken: 'token-1' },
    }))
  })

  it('envia o token ao criar conta', async () => {
    render(<LoginPage />)
    fireEvent.click(screen.getByRole('button', { name: 'Criar conta' }))
    fillAndSubmit()
    await waitFor(() => expect(mockSignUp).toHaveBeenCalled())
    expect(mockSignUp.mock.calls[0][0].options.captchaToken).toBe('token-1')
  })

  it('envia o token ao pedir redefinição de senha', async () => {
    render(<LoginPage />)
    fireEvent.click(screen.getByRole('button', { name: 'Esqueci minha senha' }))
    fillAndSubmit()
    await waitFor(() => expect(mockReset).toHaveBeenCalled())
    expect(mockReset.mock.calls[0][1].captchaToken).toBe('token-1')
  })

  it('usa um token novo na tentativa seguinte a um erro', async () => {
    mockSignIn.mockResolvedValueOnce({ error: { message: 'Invalid login credentials' } })
    render(<LoginPage />)
    fillAndSubmit()
    await screen.findByText('Email ou senha incorretos.')
    fillAndSubmit()
    await waitFor(() => expect(mockSignIn).toHaveBeenCalledTimes(2))
    expect(mockSignIn.mock.calls[1][0].options.captchaToken).toBe('token-2')
  })
})

describe('LoginPage sem site key', () => {
  it('não mostra o widget e entra sem token', async () => {
    vi.stubEnv('NEXT_PUBLIC_TURNSTILE_SITE_KEY', '')
    render(<LoginPage />)
    expect(screen.queryByTestId('turnstile')).not.toBeInTheDocument()
    fillAndSubmit()
    await waitFor(() => expect(mockSignIn).toHaveBeenCalledWith({
      email: 'aluno@exemplo.com', password: 'segredo123', options: { captchaToken: undefined },
    }))
  })
})
