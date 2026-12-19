import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const { mockGetSession, mockRefreshSession, mockSignOut } = vi.hoisted(() => ({
  mockGetSession:     vi.fn(),
  mockRefreshSession: vi.fn(),
  mockSignOut:        vi.fn(),
}))

vi.mock('../supabase', () => ({
  createClient: () => ({
    auth: { getSession: mockGetSession, refreshSession: mockRefreshSession, signOut: mockSignOut },
  }),
}))

import { accountApi, ApiAuthError, ApiError, ApiLimitError, plansApi, subjectsApi } from '../api'

const respondWith = (status: number, body: unknown) =>
  vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify(body), { status }))

const sessionWith = (accessToken: string) => ({ data: { session: { access_token: accessToken } }, error: null })

const authorizationOf = (call: number): string | undefined =>
  (vi.mocked(fetch).mock.calls[call][1]?.headers as Record<string, string> | undefined)?.Authorization

const mockAssign = vi.fn()

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('fetch', vi.fn())
  vi.stubGlobal('location', { ...window.location, assign: mockAssign, origin: 'http://localhost:3000', pathname: '/plan/abc', search: '?week=2' })
  mockGetSession.mockResolvedValue(sessionWith('expired-token'))
  mockSignOut.mockResolvedValue({ error: null })
})

afterEach(() => { vi.unstubAllGlobals() })

describe('subjectsApi.uploadPdf', () => {
  const file = new File(['%PDF-1.4'], 'ementa.pdf', { type: 'application/pdf' })

  it('lança ApiLimitError quando a cota de IA acabou', async () => {
    const usage = { used: 10, max: 10, percent: 100 }
    respondWith(402, { limited: true, upgrade_url: '/planos', usage })

    const error = await subjectsApi.uploadPdf(file).catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(ApiLimitError)
    expect(error).toMatchObject({ upgrade_url: '/planos', usage })
  })

  it('mantém o código do erro de PDF para a tela explicar o problema', async () => {
    respondWith(422, { code: 'PDF_SCANNED', error: 'Texto não reconhecido no PDF', message: 'Parece escaneado.', hint: 'Cole o texto.' })

    const error = await subjectsApi.uploadPdf(file).catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({ status: 422, code: 'PDF_SCANNED', message: 'Parece escaneado.', hint: 'Cole o texto.' })
  })
})

const headersOf = (call: number): Record<string, string> =>
  (vi.mocked(fetch).mock.calls[call][1]?.headers ?? {}) as Record<string, string>

describe('Content-Type', () => {
  it('não manda Content-Type JSON em chamadas sem corpo, que a API recusa com 400', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 204 }))

    await accountApi.delete()

    expect(vi.mocked(fetch).mock.calls[0][1]?.method).toBe('DELETE')
    expect(headersOf(0)['Content-Type']).toBeUndefined()
    expect(authorizationOf(0)).toBe('Bearer expired-token')
  })
})

describe('API errors', () => {
  it('lança ApiError com a mensagem em pt-BR que a API mandou', async () => {
    respondWith(400, { error: 'previous_blocks: no máximo 20 itens.' })

    const error = await plansApi.list().catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({ status: 400, message: 'previous_blocks: no máximo 20 itens.' })
  })

  it('usa uma mensagem genérica quando a resposta não traz erro', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response('<html>Bad Gateway</html>', { status: 502 }))

    const error = await plansApi.list().catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({ status: 502, message: 'Não foi possível concluir. Tente novamente.' })
  })
})

describe('sessão expirada (401)', () => {
  it('renova a sessão uma vez e repete a chamada com o token novo', async () => {
    respondWith(401, { error: 'Token inválido.' })
    mockRefreshSession.mockResolvedValueOnce(sessionWith('fresh-token'))
    respondWith(200, { plans: [] })

    await expect(plansApi.list()).resolves.toEqual({ plans: [] })

    expect(mockRefreshSession).toHaveBeenCalledOnce()
    expect(authorizationOf(0)).toBe('Bearer expired-token')
    expect(authorizationOf(1)).toBe('Bearer fresh-token')
    expect(mockSignOut).not.toHaveBeenCalled()
    expect(mockAssign).not.toHaveBeenCalled()
  })

  it('sai e manda para o login, voltando à mesma página, quando a renovação falha', async () => {
    respondWith(401, { error: 'Token inválido.' })
    mockRefreshSession.mockResolvedValueOnce({ data: { session: null }, error: new Error('refresh_token_not_found') })

    await expect(plansApi.list()).rejects.toBeInstanceOf(ApiAuthError)

    expect(fetch).toHaveBeenCalledOnce()
    expect(mockSignOut).toHaveBeenCalledOnce()
    expect(mockAssign).toHaveBeenCalledWith(`/login?next=${encodeURIComponent('/plan/abc?week=2')}`)
  })

  it('sai e manda para o login quando a conta não existe mais, mesmo com a sessão renovada', async () => {
    respondWith(401, { error: 'Conta não encontrada. Entre novamente.' })
    mockRefreshSession.mockResolvedValueOnce(sessionWith('fresh-token'))
    respondWith(401, { error: 'Conta não encontrada. Entre novamente.' })

    await expect(plansApi.list()).rejects.toBeInstanceOf(ApiAuthError)

    expect(fetch).toHaveBeenCalledTimes(2)
    expect(mockSignOut).toHaveBeenCalledOnce()
    expect(mockAssign).toHaveBeenCalledOnce()
  })

  it('também trata o 401 do upload de PDF', async () => {
    respondWith(401, { error: 'Token inválido.' })
    mockRefreshSession.mockResolvedValueOnce(sessionWith('fresh-token'))
    respondWith(201, { subject: { id: 'subject-1' } })

    const file = new File(['%PDF-1.4'], 'ementa.pdf', { type: 'application/pdf' })
    await expect(subjectsApi.uploadPdf(file)).resolves.toEqual({ subject: { id: 'subject-1' } })
    expect(authorizationOf(1)).toBe('Bearer fresh-token')
  })
})
