/**
 * Unit tests for apps/api/src/routes/subjects.ts
 *
 * Cobre os endpoints (upload, text, ementario/complete, list, get, patch, delete), mockando
 * supabase com um builder encadeável genérico e services/subjectService.
 * Upload usa FormData/Blob globais — light-my-request 6.x envia como multipart real.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import Fastify, { type FastifyRequest, type FastifyReply } from 'fastify'
import multipart from '@fastify/multipart'

// ── Mocks ──────────────────────────────────────────────────────────────────

const {
  supabaseMock,
  mockParseSubjectFromText, mockParseSubjectFromPdf, mockSaveSubject, mockSaveSubjects, mockCompleteEmentarioEntries,
  MockPdfProcessingError, mockCheckAndIncrementApiCall, mockGetUserPlan, mockRunWithApiCallRefund,
} = vi.hoisted(() => {
  type Result = { data: unknown; error: unknown; count?: number | null }
  const queue: Result[] = []
  const next = (): Result => queue.shift() ?? { data: null, error: null }

  const raw: Record<string, unknown> = {}
  for (const name of ['select', 'insert', 'update', 'delete', 'eq', 'order']) {
    raw[name] = vi.fn(() => raw)
  }
  raw.single = vi.fn(() => Promise.resolve(next()))
  raw.then = (onFulfilled?: (v: Result) => unknown, onRejected?: (e: unknown) => unknown) =>
    Promise.resolve(next()).then(onFulfilled, onRejected)

  const from       = vi.fn(() => raw)
  const deleteUser = vi.fn()

  // Espelha PdfProcessingError — a rota faz `instanceof` com o valor importado
  // do módulo mockado, então este construtor precisa ser registrado no mock.
  class MockPdfProcessingError extends Error {
    constructor(readonly code: string) {
      super(code)
      this.name = 'PdfProcessingError'
    }
  }

  return {
    supabaseMock: {
      from,
      deleteUser,
      supabase: { from, auth: { admin: { deleteUser } } },
      queueResult: (result: Result) => { queue.push(result) },
    },
    mockParseSubjectFromText: vi.fn(),
    mockParseSubjectFromPdf:  vi.fn(),
    mockSaveSubject:          vi.fn(),
    mockSaveSubjects:         vi.fn(),
    mockCompleteEmentarioEntries: vi.fn(),
    MockPdfProcessingError,
    mockCheckAndIncrementApiCall: vi.fn(),
    mockGetUserPlan:              vi.fn(),
    mockRunWithApiCallRefund:     vi.fn((_userId: string, run: () => Promise<unknown>) => run()),
  }
})

vi.mock('../../lib/supabase', () => ({
  supabase: supabaseMock.supabase,
}))

vi.mock('../../lib/limits', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../lib/limits')>(),
  checkAndIncrementApiCall: mockCheckAndIncrementApiCall,
  getUserPlan:              mockGetUserPlan,
  runWithApiCallRefund:     mockRunWithApiCallRefund,
}))

vi.mock('../../services/subjectService', () => ({
  parseSubjectFromText: mockParseSubjectFromText,
  parseSubjectFromPdf:  mockParseSubjectFromPdf,
  saveSubject:          mockSaveSubject,
  saveSubjects:         mockSaveSubjects,
  completeEmentarioEntries: mockCompleteEmentarioEntries,
  PdfProcessingError:   MockPdfProcessingError,
  MAX_OCR_PAGES:        20,
  MAX_PDF_PAGES:        200,
}))

// ── Imports após mock ─────────────────────────────────────────────────────

import { MAX_LABEL_CHARS, MAX_SUBJECT_TEXT_CHARS } from '@educarseia/types'
import { subjectsRoutes } from '../subjects'

const TEST_USER_ID = 'user-1'

const buildApp = async () => {
  const app = Fastify()
  app.decorate('authenticate', async (request: FastifyRequest, _reply: FastifyReply) => {
    request.user = { sub: TEST_USER_ID }
  })
  await app.register(multipart, { limits: { fileSize: 10 * 1024 * 1024 } })
  await app.register(subjectsRoutes, { prefix: '/api/subjects' })
  await app.ready()
  return app
}

const parsedSubject = { name: 'Cálculo I', topics: [], bibliography: [], prerequisites: [] }
const ementarioEntries = [
  { index: 0, name: 'Cálculo I', code: 'MAT-101', workload_hours: 60, source_text: 'DISCIPLINA\nCálculo I\nEMENTA\nLimites.' },
  { index: 1, name: 'Álgebra Linear', code: 'MAT-202', workload_hours: 60, source_text: 'DISCIPLINA\nÁlgebra Linear\nEMENTA\nVetores.' },
]
const validSourceText = 'DISCIPLINA\nCálculo I\nEMENTA\nLimites, derivadas e integrais de funções reais.'

const quotaExhausted = {
  allowed: false,
  limited: { limited: true, upgrade_url: '/planos', usage: { used: 10, max: 10, percent: 100 } },
}

beforeEach(() => {
  vi.clearAllMocks()
  mockGetUserPlan.mockResolvedValue('free')
  mockCheckAndIncrementApiCall.mockResolvedValue({ allowed: true })
})

// ── POST /upload ─────────────────────────────────────────────────────────────

describe('POST /api/subjects/upload', () => {
  // @fastify/busboy < 3.2.1 (GHSA-x8mw-p69m-v3mx): a part header named
  // `__proto__` made the multipart parser throw instead of reading the part.
  it.each(['__proto__', 'constructor'])('lê o PDF quando a parte traz um header chamado %s', async (headerName) => {
    mockParseSubjectFromPdf.mockResolvedValueOnce({ kind: 'single', subject: parsedSubject })
    mockSaveSubject.mockResolvedValueOnce({ id: 'subject-1', name: 'Cálculo I' })

    const boundary = 'educarseboundary'
    const payload = [
      `--${boundary}`,
      'Content-Disposition: form-data; name="file"; filename="ementa.pdf"',
      'Content-Type: application/pdf',
      `${headerName}: x`,
      '',
      '%PDF-1.4',
      `--${boundary}--`,
      '',
    ].join('\r\n')

    const app = await buildApp()
    const res = await app.inject({
      method: 'POST',
      url: '/api/subjects/upload',
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload,
    })

    expect(res.statusCode).toBe(201)
  })

  it('retorna 201 com a ementa salva quando PDF tem 1 disciplina', async () => {
    mockParseSubjectFromPdf.mockResolvedValueOnce({ kind: 'single', subject: parsedSubject })
    mockSaveSubject.mockResolvedValueOnce({ id: 'subject-1', name: 'Cálculo I' })

    const form = new FormData()
    form.append('file', new Blob([Buffer.from('%PDF-1.4')], { type: 'application/pdf' }), 'ementa.pdf')

    const app = await buildApp()
    const res = await app.inject({ method: 'POST', url: '/api/subjects/upload', payload: form })

    expect(res.statusCode).toBe(201)
    expect(res.json()).toEqual({ subject: { id: 'subject-1', name: 'Cálculo I' } })
    expect(mockSaveSubject).toHaveBeenCalledWith(TEST_USER_ID, parsedSubject, '', 'pdf')
  })

  it('retorna a lista de disciplinas e o teto do usuário quando PDF é ementário', async () => {
    mockParseSubjectFromPdf.mockResolvedValueOnce({ kind: 'ementario', entries: ementarioEntries })
    mockGetUserPlan.mockResolvedValueOnce('free')
    supabaseMock.queueResult({ data: null, error: null, count: 1 })

    const form = new FormData()
    form.append('file', new Blob([Buffer.from('%PDF-1.4')], { type: 'application/pdf' }), 'ementario.pdf')

    const app = await buildApp()
    const res = await app.inject({ method: 'POST', url: '/api/subjects/upload', payload: form })

    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ isEmentario: true, entries: ementarioEntries, selection_limit: 1 })
    expect(mockSaveSubject).not.toHaveBeenCalled()
    expect(mockCompleteEmentarioEntries).not.toHaveBeenCalled()
  })

  it('retorna 402 sem abrir o PDF quando a cota de IA acabou', async () => {
    mockCheckAndIncrementApiCall.mockResolvedValueOnce(quotaExhausted)

    const form = new FormData()
    form.append('file', new Blob([Buffer.from('%PDF-1.4')], { type: 'application/pdf' }), 'ementa.pdf')

    const app = await buildApp()
    const res = await app.inject({ method: 'POST', url: '/api/subjects/upload', payload: form })

    expect(res.statusCode).toBe(402)
    expect(res.json()).toEqual(quotaExhausted.limited)
    expect(mockParseSubjectFromPdf).not.toHaveBeenCalled()
  })

  it('retorna 400 quando nenhum arquivo é enviado', async () => {
    const form = new FormData()
    form.append('note', 'sem arquivo')

    const app = await buildApp()
    const res = await app.inject({ method: 'POST', url: '/api/subjects/upload', payload: form })

    expect(res.statusCode).toBe(400)
    expect(res.json()).toEqual({ error: 'Nenhum arquivo enviado' })
    expect(mockParseSubjectFromPdf).not.toHaveBeenCalled()
  })

  it('retorna 400 quando o arquivo enviado não é PDF', async () => {
    const form = new FormData()
    form.append('file', new Blob([Buffer.from('conteúdo')], { type: 'text/plain' }), 'ementa.txt')

    const app = await buildApp()
    const res = await app.inject({ method: 'POST', url: '/api/subjects/upload', payload: form })

    expect(res.statusCode).toBe(400)
    expect(res.json()).toEqual({ error: 'Apenas PDF' })
    expect(mockParseSubjectFromPdf).not.toHaveBeenCalled()
  })

  it.each([
    ['PDF_SCANNED', 422, 'reconhecer texto'],
    ['PDF_INVALID', 422, 'corrompido ou protegido'],
    ['PDF_OCR_TOO_LONG', 422, 'até 20 páginas'],
    ['PDF_OCR_FAILED', 503, 'Tente novamente'],
    ['PDF_TOO_LONG', 413, 'até 200 páginas'],
    ['PDF_OCR_BUSY', 503, 'alguns minutos'],
    ['PDF_EMENTARIO_UNRECOGNIZED', 422, 'separar as disciplinas'],
  ])('traduz %s para status %i com mensagem acionável', async (code, status, messageExcerpt) => {
    // given
    mockParseSubjectFromPdf.mockRejectedValueOnce(new MockPdfProcessingError(code))

    const form = new FormData()
    form.append('file', new Blob([Buffer.from('%PDF-1.4')], { type: 'application/pdf' }), 'scanned.pdf')

    // when
    const app = await buildApp()
    const res = await app.inject({ method: 'POST', url: '/api/subjects/upload', payload: form })

    // then
    expect(res.statusCode).toBe(status)
    const body = res.json()
    expect(body.code).toBe(code)
    expect(body.error).toEqual(expect.any(String))
    expect(body.message).toContain(messageExcerpt)
    expect(body.hint).toContain('Inserir texto')
    expect(mockSaveSubject).not.toHaveBeenCalled()
  })

  it('pede para tentar de novo mais tarde quando o OCR está lotado', async () => {
    // given
    mockParseSubjectFromPdf.mockRejectedValueOnce(new MockPdfProcessingError('PDF_OCR_BUSY'))
    const form = new FormData()
    form.append('file', new Blob([Buffer.from('%PDF-1.4')], { type: 'application/pdf' }), 'scanned.pdf')
    // when
    const app = await buildApp()
    const res = await app.inject({ method: 'POST', url: '/api/subjects/upload', payload: form })
    // then
    expect(res.statusCode).toBe(503)
    expect(res.headers['retry-after']).toBe('60')
  })
})

// ── POST /text ────────────────────────────────────────────────────────────────

describe('POST /api/subjects/text', () => {
  it('retorna 201 com a ementa salva quando há 1 disciplina', async () => {
    const text = 'texto da ementa enviado manualmente pelo usuário '.repeat(2)
    mockParseSubjectFromText.mockResolvedValueOnce({ kind: 'single', subject: { name: 'Física I', topics: [] } })
    mockSaveSubject.mockResolvedValueOnce({ id: 'subject-2', name: 'Física I' })

    const app = await buildApp()
    const res = await app.inject({ method: 'POST', url: '/api/subjects/text', payload: { text } })

    expect(res.statusCode).toBe(201)
    expect(res.json()).toEqual({ subject: { id: 'subject-2', name: 'Física I' } })
    expect(mockSaveSubject).toHaveBeenCalledWith(TEST_USER_ID, { name: 'Física I', topics: [] }, text, 'text')
  })

  it('retorna a lista de disciplinas quando texto é ementário', async () => {
    const text = 'ementário com 2 disciplinas detalhadas '.repeat(3)
    mockParseSubjectFromText.mockResolvedValueOnce({ kind: 'ementario', entries: ementarioEntries })
    mockGetUserPlan.mockResolvedValueOnce('pro')
    supabaseMock.queueResult({ data: null, error: null, count: 30 })

    const app = await buildApp()
    const res = await app.inject({ method: 'POST', url: '/api/subjects/text', payload: { text } })

    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ isEmentario: true, entries: ementarioEntries, selection_limit: 5 })
    expect(mockSaveSubject).not.toHaveBeenCalled()
  })

  it('retorna 400 quando o texto tem menos de 50 caracteres', async () => {
    const app = await buildApp()
    const res = await app.inject({ method: 'POST', url: '/api/subjects/text', payload: { text: 'muito curto' } })

    expect(res.statusCode).toBe(400)
    expect(mockParseSubjectFromText).not.toHaveBeenCalled()
  })

  it('aceita texto exatamente no tamanho máximo', async () => {
    mockParseSubjectFromText.mockResolvedValueOnce({ kind: 'single', subject: parsedSubject })
    mockSaveSubject.mockResolvedValueOnce({ id: 'subject-1', name: 'Cálculo I' })

    const app = await buildApp()
    const res = await app.inject({ method: 'POST', url: '/api/subjects/text', payload: { text: 'x'.repeat(MAX_SUBJECT_TEXT_CHARS) } })

    expect(res.statusCode).toBe(201)
  })

  it('retorna 400 sem processar quando o texto passa do tamanho máximo', async () => {
    const app = await buildApp()
    const res = await app.inject({ method: 'POST', url: '/api/subjects/text', payload: { text: 'x'.repeat(MAX_SUBJECT_TEXT_CHARS + 1) } })

    expect(res.statusCode).toBe(400)
    expect(mockParseSubjectFromText).not.toHaveBeenCalled()
  })
})

// ── POST /ementario/complete ──────────────────────────────────────────────────

describe('POST /api/subjects/ementario/complete', () => {
  const completeUrl = '/api/subjects/ementario/complete'

  it('completa com IA apenas as disciplinas escolhidas e salva cada uma com seu trecho', async () => {
    mockGetUserPlan.mockResolvedValueOnce('pro')
    supabaseMock.queueResult({ data: null, error: null, count: 3 })
    mockCompleteEmentarioEntries.mockResolvedValueOnce([parsedSubject])
    mockSaveSubjects.mockResolvedValueOnce([{ id: 'subject-1', name: 'Cálculo I' }])

    const app = await buildApp()
    const res = await app.inject({ method: 'POST', url: completeUrl, payload: { source_type: 'pdf', entries: [{ source_text: validSourceText }] } })

    expect(res.statusCode).toBe(201)
    expect(res.json()).toEqual({ subjects: [{ id: 'subject-1', name: 'Cálculo I' }] })
    expect(mockCompleteEmentarioEntries).toHaveBeenCalledWith([validSourceText])
    expect(mockSaveSubjects).toHaveBeenCalledWith(TEST_USER_ID, [{ parsed: parsedSubject, rawText: validSourceText }], 'pdf')
    expect(mockCheckAndIncrementApiCall).toHaveBeenCalledWith(TEST_USER_ID, 'pro', 1)
    expect(mockRunWithApiCallRefund).toHaveBeenCalledWith(TEST_USER_ID, expect.any(Function), 1)
  })

  it('não salva nada quando a IA falha', async () => {
    supabaseMock.queueResult({ data: null, error: null, count: 0 })
    mockCompleteEmentarioEntries.mockRejectedValueOnce(new Error('IA indisponível'))

    const app = await buildApp()
    const res = await app.inject({ method: 'POST', url: completeUrl, payload: { source_type: 'pdf', entries: [{ source_text: validSourceText }] } })

    expect(res.statusCode).toBe(500)
    expect(mockSaveSubjects).not.toHaveBeenCalled()
  })

  it('retorna 400 sem a origem do documento', async () => {
    const app = await buildApp()
    const res = await app.inject({ method: 'POST', url: completeUrl, payload: { entries: [{ source_text: validSourceText }] } })

    expect(res.statusCode).toBe(400)
    expect(mockCompleteEmentarioEntries).not.toHaveBeenCalled()
  })

  it('retorna 402 sem chamar a IA quando a escolha excede o saldo de planos', async () => {
    mockGetUserPlan.mockResolvedValueOnce('free')
    supabaseMock.queueResult({ data: null, error: null, count: 1 })
    const entries = [{ source_text: validSourceText }, { source_text: validSourceText }]

    const app = await buildApp()
    const res = await app.inject({ method: 'POST', url: completeUrl, payload: { source_type: 'pdf', entries } })

    expect(res.statusCode).toBe(402)
    expect(res.json()).toMatchObject({ limited: true, upgrade_url: '/planos' })
    expect(mockCompleteEmentarioEntries).not.toHaveBeenCalled()
  })

  it('retorna 400 acima do teto de disciplinas', async () => {
    const entries = Array.from({ length: 6 }, () => ({ source_text: validSourceText }))

    const app = await buildApp()
    const res = await app.inject({ method: 'POST', url: completeUrl, payload: { source_type: 'pdf', entries } })

    expect(res.statusCode).toBe(400)
    expect(mockCompleteEmentarioEntries).not.toHaveBeenCalled()
  })
})

// ── POST /batch (removida) ────────────────────────────────────────────────────

describe('POST /api/subjects/batch', () => {
  it('não existe mais: ementas só são salvas a partir do que a IA analisou', async () => {
    const app = await buildApp()
    const res = await app.inject({ method: 'POST', url: '/api/subjects/batch', payload: { subjects: [parsedSubject] } })

    expect(res.statusCode).toBe(404)
    expect(mockSaveSubject).not.toHaveBeenCalled()
    expect(mockSaveSubjects).not.toHaveBeenCalled()
  })
})

// ── GET /api/subjects ─────────────────────────────────────────────────────────

describe('GET /api/subjects', () => {
  it('retorna 200 com a lista de ementas do usuário', async () => {
    supabaseMock.queueResult({ data: [{ id: 'subject-1', name: 'Cálculo I' }], error: null })

    const app = await buildApp()
    const res = await app.inject({ method: 'GET', url: '/api/subjects' })

    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ subjects: [{ id: 'subject-1', name: 'Cálculo I' }] })
    expect(supabaseMock.from).toHaveBeenCalledWith('subjects')
  })
})

// ── GET /api/subjects/:id ─────────────────────────────────────────────────────

describe('GET /api/subjects/:id', () => {
  it('retorna 200 com a ementa quando encontrada', async () => {
    supabaseMock.queueResult({ data: { id: 'subject-1', name: 'Cálculo I' }, error: null })

    const app = await buildApp()
    const res = await app.inject({ method: 'GET', url: '/api/subjects/11111111-1111-4111-8111-111111111111' })

    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ subject: { id: 'subject-1', name: 'Cálculo I' } })
  })

  it('retorna 404 quando a ementa não existe ou não pertence ao usuário', async () => {
    supabaseMock.queueResult({ data: null, error: null })

    const app = await buildApp()
    const res = await app.inject({ method: 'GET', url: '/api/subjects/22222222-2222-4222-8222-222222222222' })

    expect(res.statusCode).toBe(404)
    expect(res.json()).toEqual({ error: 'Ementa não encontrada' })
  })
})

// ── PATCH /api/subjects/:id ───────────────────────────────────────────────────

describe('PATCH /api/subjects/:id', () => {
  it('retorna 200 com os campos atualizados', async () => {
    supabaseMock.queueResult({ data: { id: 'subject-1', name: 'Cálculo I — Atualizado' }, error: null })

    const app = await buildApp()
    const res = await app.inject({ method: 'PATCH', url: '/api/subjects/11111111-1111-4111-8111-111111111111', payload: { name: 'Cálculo I — Atualizado' } })

    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ subject: { id: 'subject-1', name: 'Cálculo I — Atualizado' } })
  })

  it('retorna 404 quando a ementa não existe ou não pertence ao usuário', async () => {
    supabaseMock.queueResult({ data: null, error: null })

    const app = await buildApp()
    const res = await app.inject({ method: 'PATCH', url: '/api/subjects/22222222-2222-4222-8222-222222222222', payload: { name: 'X' } })

    expect(res.statusCode).toBe(404)
    expect(res.json()).toEqual({ error: 'Ementa não encontrada' })
  })
})

// ── DELETE /api/subjects/:id ──────────────────────────────────────────────────

describe('DELETE /api/subjects/:id', () => {
  it('retorna 204 ao excluir a ementa do usuário', async () => {
    supabaseMock.queueResult({ data: null, error: null })

    const app = await buildApp()
    const res = await app.inject({ method: 'DELETE', url: '/api/subjects/11111111-1111-4111-8111-111111111111' })

    expect(res.statusCode).toBe(204)
    expect(supabaseMock.from).toHaveBeenCalledWith('subjects')
  })
})

// ── Validação de ids e do PATCH ───────────────────────────────────────────────

describe('validação de entrada das ementas', () => {
  it.each([
    ['GET', '/api/subjects/nao-e-uuid', undefined],
    ['PATCH', '/api/subjects/nao-e-uuid', { name: 'X' }],
    ['DELETE', '/api/subjects/nao-e-uuid', undefined],
  ] as const)('%s %s retorna 400 sem consultar o banco', async (method, url, payload) => {
    const app = await buildApp()
    const res = await app.inject({ method, url, payload })

    expect(res.statusCode).toBe(400)
    expect(supabaseMock.from).not.toHaveBeenCalled()
  })

  it.each([
    ['corpo vazio', {}],
    ['nome vazio', { name: '' }],
    ['nome longo', { name: 'x'.repeat(MAX_LABEL_CHARS + 1) }],
    ['curso longo', { course: 'x'.repeat(MAX_LABEL_CHARS + 1) }],
    ['créditos fracionados', { credits: 4.5 }],
    ['créditos negativos', { credits: -1 }],
    ['código não textual', { code: { $ne: null } }],
  ])('PATCH retorna 400 sem consultar o banco: %s', async (_case, payload) => {
    const app = await buildApp()
    const res = await app.inject({ method: 'PATCH', url: '/api/subjects/11111111-1111-4111-8111-111111111111', payload })

    expect(res.statusCode).toBe(400)
    expect(supabaseMock.from).not.toHaveBeenCalled()
  })

  it('PATCH aceita limpar campos opcionais com null', async () => {
    supabaseMock.queueResult({ data: { id: '11111111-1111-4111-8111-111111111111', course: null, credits: null }, error: null })

    const app = await buildApp()
    const res = await app.inject({ method: 'PATCH', url: '/api/subjects/11111111-1111-4111-8111-111111111111', payload: { course: null, credits: null } })

    expect(res.statusCode).toBe(200)
  })
})
