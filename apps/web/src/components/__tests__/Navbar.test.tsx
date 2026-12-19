import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'

const mockPathname = vi.fn<() => string>()
const mockGetSession = vi.fn()

vi.mock('next/navigation', () => ({
  usePathname: () => mockPathname(),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}))
vi.mock('@/lib/supabase', () => ({
  createClient: () => ({ auth: { getSession: mockGetSession, signOut: vi.fn() } }),
}))

import { Navbar } from '../Navbar'

const withSession = (hasSession: boolean) =>
  mockGetSession.mockResolvedValue({ data: { session: hasSession ? { user: { id: 'u1' } } : null } })

describe('Navbar', () => {
  beforeEach(() => vi.clearAllMocks())

  it.each(['/termos', '/privacidade', '/planos'])('mostra só "Entrar" para visitante em %s', async path => {
    mockPathname.mockReturnValue(path)
    withSession(false)
    render(<Navbar />)

    expect(await screen.findByRole('link', { name: 'Entrar' })).toHaveAttribute('href', '/login')
    expect(screen.queryByTitle('Novo plano')).not.toBeInTheDocument()
    expect(screen.queryByTitle('Sair')).not.toBeInTheDocument()
    expect(screen.queryByTitle('Minha conta')).not.toBeInTheDocument()
  })

  it('mantém o cabeçalho do app para quem está logado em página pública', async () => {
    mockPathname.mockReturnValue('/termos')
    withSession(true)
    render(<Navbar />)

    expect(await screen.findByTitle('Sair')).toBeInTheDocument()
    expect(screen.getByTitle('Novo plano')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Entrar' })).not.toBeInTheDocument()
  })

  it('não mostra controles enquanto o estado de login é desconhecido', () => {
    mockPathname.mockReturnValue('/termos')
    mockGetSession.mockReturnValue(new Promise(() => {}))
    render(<Navbar />)

    expect(screen.queryByTitle('Sair')).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Entrar' })).not.toBeInTheDocument()
  })

  it('mantém o cabeçalho do app em páginas privadas sem consultar a sessão', () => {
    mockPathname.mockReturnValue('/dashboard')
    render(<Navbar />)

    expect(screen.getByTitle('Sair')).toBeInTheDocument()
    expect(mockGetSession).not.toHaveBeenCalled()
  })

  it.each(['/', '/login'])('não renderiza em %s', path => {
    mockPathname.mockReturnValue(path)
    const { container } = render(<Navbar />)
    expect(container).toBeEmptyDOMElement()
  })
})
