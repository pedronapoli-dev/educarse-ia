import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('../supabase', () => ({
  createClient: () => ({ auth: { getSession: async () => ({ data: { session: null } }) } }),
}))

import { ApiLimitError, subjectsApi } from '../api'

const respondWith = (status: number, body: unknown) =>
  vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify(body), { status }))

describe('subjectsApi.uploadPdf', () => {
  const file = new File(['%PDF-1.4'], 'ementa.pdf', { type: 'application/pdf' })

  beforeEach(() => { vi.stubGlobal('fetch', vi.fn()) })
  afterEach(() => { vi.unstubAllGlobals() })

  it('lança ApiLimitError quando a cota de IA acabou', async () => {
    const usage = { used: 10, max: 10, percent: 100 }
    respondWith(402, { limited: true, upgrade_url: '/planos', usage })

    const error = await subjectsApi.uploadPdf(file).catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(ApiLimitError)
    expect(error).toMatchObject({ upgrade_url: '/planos', usage })
  })

  it('mantém o código do erro de PDF para a tela explicar o problema', async () => {
    respondWith(422, { code: 'PDF_SCANNED', error: 'Texto não reconhecido no PDF' })

    await expect(subjectsApi.uploadPdf(file)).rejects.toMatchObject({ status: 422, code: 'PDF_SCANNED' })
  })
})
