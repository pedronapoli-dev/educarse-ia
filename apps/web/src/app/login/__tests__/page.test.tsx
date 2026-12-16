import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

const { mockPush, mockSignIn } = vi.hoisted(() => ({ mockPush: vi.fn(), mockSignIn: vi.fn() }))

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mockPush, refresh: vi.fn() }) }))
vi.mock('@/lib/supabase', () => ({ createClient: () => ({ auth: { signInWithPassword: mockSignIn } }) }))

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
})
