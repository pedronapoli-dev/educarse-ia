/**
 * Unit tests for apps/api/src/services/exerciseService.ts
 *
 * generateAndSaveExercises: mocks generate() + supabase.from('exercises').
 * answerExercise: mocks supabase update chain. Tests cover valid generation
 * (no answer key sent back), malformed AI responses, invalid exercise type
 * defaulting to 'conceitual', DB errors, first-answer-only and 404.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'

// ── Mocks ─────────────────────────────────────────────────────────────────────

const { mockGenerate, mockFrom, mockChain } = vi.hoisted(() => {
  const mockGenerate = vi.fn()
  const chain: Record<string, unknown> = {}
  for (const m of ['select', 'insert', 'update', 'delete', 'eq', 'order', 'gte', 'is', 'limit', 'filter']) {
    chain[m] = vi.fn(() => chain)
  }
  chain.single = vi.fn()
  chain.maybeSingle = vi.fn()
  chain.then = vi.fn()
  const mockFrom = vi.fn(() => chain)
  return { mockGenerate, mockFrom, mockChain: chain }
})

vi.mock('../../lib/anthropic', () => ({
  generate: mockGenerate,
  parseJsonResponse: <T>(response: string, label: string): T => {
    try { return JSON.parse(response) as T }
    catch { throw new Error(`Falha ao parsear ${label} da IA. Tente novamente.`) }
  },
}))

vi.mock('../../lib/supabase', () => ({
  supabase: { from: mockFrom },
}))

// ── Imports após mock ─────────────────────────────────────────────────────────

import { generateAndSaveExercises, answerExercise } from '../exerciseService'

// ── Fixtures ──────────────────────────────────────────────────────────────────

const baseParams = {
  userId:      'u1',
  planId:      'plan-1',
  topic:       'Derivadas',
  subjectName: 'Cálculo I',
}

const rawExercise = {
  question:        'O que é uma derivada?',
  options:         [{ key: 'a', text: 'Taxa de variação' }, { key: 'b', text: 'Área sob curva' }],
  answer:          'a',
  explanation:     'Derivada mede a taxa de variação instantânea.',
  type:            'conceitual',
  scaffolded_hint: 'Pense em velocidade.',
}

const questionFields = {
  id: 'ex-1', user_id: 'u1', plan_id: 'plan-1', topic: 'Derivadas',
  question: rawExercise.question, options: rawExercise.options, type: rawExercise.type, scaffolded_hint: rawExercise.scaffolded_hint,
}
const savedExercise = { ...questionFields, answer: rawExercise.answer, explanation: rawExercise.explanation, user_answer: null, answered_at: null }

beforeEach(() => { vi.clearAllMocks() })

// ── generateAndSaveExercises ──────────────────────────────────────────────────

describe('generateAndSaveExercises', () => {
  it('insere exercícios no banco e retorna os dados salvos quando a IA responde corretamente', async () => {
    // given
    mockGenerate.mockResolvedValueOnce(JSON.stringify([rawExercise]))
    mockChain.then = vi.fn(
      (ok?: (v: { data: unknown; error: unknown }) => unknown) =>
        Promise.resolve({ data: [savedExercise], error: null }).then(ok)
    )
    // when
    const result = await generateAndSaveExercises(baseParams)
    // then
    expect(mockFrom).toHaveBeenCalledWith('exercises')
    expect(result).toEqual([{ ...questionFields, user_answer: null, answered_at: null }])
    expect(result[0]).not.toHaveProperty('answer')
    expect(result[0]).not.toHaveProperty('explanation')
  })

  it('lança AiResponseError 502 sem gravar nada quando a IA retorna um objeto em vez de array', async () => {
    // given
    mockGenerate.mockResolvedValueOnce(JSON.stringify({ not: 'an array' }))
    // when / then
    await expect(generateAndSaveExercises(baseParams))
      .rejects.toMatchObject({ name: 'AiResponseError', statusCode: 502, failure: 'invalid' })
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it.each([
    ['sem alternativas',             { ...rawExercise, options: null }],
    ['com gabarito fora das opções', { ...rawExercise, answer: 'd' }],
    ['sem enunciado',                { ...rawExercise, question: undefined }],
  ])('lança AiResponseError 502 sem gravar nada quando a questão vem %s', async (_label, malformed) => {
    // given
    mockGenerate.mockResolvedValueOnce(JSON.stringify([malformed]))
    // when / then
    await expect(generateAndSaveExercises(baseParams))
      .rejects.toMatchObject({ name: 'AiResponseError', statusCode: 502, failure: 'invalid' })
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it('recusa mais questões que as pedidas', async () => {
    // given: pediu 1, veio 2
    mockGenerate.mockResolvedValueOnce(JSON.stringify([rawExercise, rawExercise]))
    // when / then
    await expect(generateAndSaveExercises({ ...baseParams, count: 1 }))
      .rejects.toMatchObject({ name: 'AiResponseError', failure: 'invalid' })
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it('normaliza tipo inválido para `conceitual`', async () => {
    // given
    const exerciseComTipoInvalido = { ...rawExercise, type: 'tipo_inexistente' }
    mockGenerate.mockResolvedValueOnce(JSON.stringify([exerciseComTipoInvalido]))
    let capturedRows: unknown[] = []
    mockChain.insert = vi.fn((rows: unknown[]) => {
      capturedRows = rows
      return mockChain
    })
    mockChain.then = vi.fn(
      (ok?: (v: { data: unknown; error: unknown }) => unknown) =>
        Promise.resolve({ data: [savedExercise], error: null }).then(ok)
    )
    // when
    await generateAndSaveExercises(baseParams)
    // then
    expect((capturedRows[0] as Record<string, unknown>).type).toBe('conceitual')
  })

  it('lança erro quando o insert no banco falha', async () => {
    // given
    mockGenerate.mockResolvedValueOnce(JSON.stringify([rawExercise]))
    mockChain.then = vi.fn(
      (ok?: (v: { data: unknown; error: unknown }) => unknown) =>
        Promise.resolve({ data: null, error: { message: 'insert error' } }).then(ok)
    )
    // when / then
    await expect(generateAndSaveExercises(baseParams)).rejects.toMatchObject({ message: 'insert error' })
  })
})

// ── answerExercise ────────────────────────────────────────────────────────────

describe('answerExercise', () => {
  const answerKey = { answer: 'a', explanation: rawExercise.explanation }

  it('salva só a primeira resposta e devolve o gabarito', async () => {
    // given
    mockChain.maybeSingle = vi.fn(() => Promise.resolve({ data: { ...answerKey, user_answer: 'b' }, error: null }))
    // when
    const result = await answerExercise('u1', 'ex-1', 'b')
    // then
    expect(mockChain.update).toHaveBeenCalledWith(expect.objectContaining({ user_answer: 'b' }))
    expect(mockChain.is).toHaveBeenCalledWith('user_answer', null)
    expect(mockChain.eq).toHaveBeenCalledWith('user_id', 'u1')
    expect(result).toEqual({ user_answer: 'b', correct: false, answer: 'a', explanation: rawExercise.explanation })
  })

  it('devolve a resposta já salva, sem trocá-la, quando o exercício já foi respondido', async () => {
    // given: o update não casa nenhuma linha; a leitura traz a primeira resposta
    mockChain.maybeSingle = vi.fn()
      .mockResolvedValueOnce({ data: null, error: null })
      .mockResolvedValueOnce({ data: { ...answerKey, user_answer: 'b' }, error: null })
    // when: tenta de novo com a alternativa certa
    const result = await answerExercise('u1', 'ex-1', 'a')
    // then
    expect(result).toEqual({ user_answer: 'b', correct: false, answer: 'a', explanation: rawExercise.explanation })
  })

  it('lança 404 quando o exercício não existe ou é de outro usuário', async () => {
    // given
    mockChain.maybeSingle = vi.fn(() => Promise.resolve({ data: null, error: null }))
    // when / then
    await expect(answerExercise('u1', 'ex-x', 'a'))
      .rejects.toMatchObject({ statusCode: 404, message: 'Exercício não encontrado.' })
  })

  it('lança erro quando o update no banco falha', async () => {
    // given
    mockChain.maybeSingle = vi.fn(() => Promise.resolve({ data: null, error: { message: 'update error' } }))
    // when / then
    await expect(answerExercise('u1', 'ex-1', 'b')).rejects.toMatchObject({ message: 'update error' })
  })
})
