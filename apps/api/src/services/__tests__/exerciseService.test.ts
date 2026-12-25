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
  const mockFrom = vi.fn((_table?: string) => chain)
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

const planContext = {
  application_context: 'Passar na prova final',
  subjects: {
    name: 'Cálculo I', course: 'Engenharia', description: null,
    raw_text: 'Limites, derivadas e integrais. Aplicações em otimização.',
    topics: ['Limites', 'Derivadas'], bibliography: ['STEWART, J. Cálculo. Cengage.'], prerequisites: ['Pré-cálculo'],
  },
}

const generatedJson = (exercises: unknown[]) => JSON.stringify({ exercises })
const reviewJson = (verdicts: unknown[]) => JSON.stringify({ verdicts })
const approveAll = (count: number) => reviewJson(Array.from({ length: count }, (_, index) => ({ index, approve: true })))

// Primeira chamada de generate() cria as questões; a segunda é o revisor.
const arrangeGeneration = (exercises: unknown[], review: string = approveAll(exercises.length)) => {
  mockGenerate.mockResolvedValueOnce(generatedJson(exercises)).mockResolvedValueOnce(review)
}

beforeEach(() => {
  vi.clearAllMocks()
  mockGenerate.mockReset()   // respostas enfileiradas e não usadas não vazam para o teste seguinte
  mockChain.maybeSingle = vi.fn().mockResolvedValue({ data: planContext, error: null })
})

// ── generateAndSaveExercises ──────────────────────────────────────────────────

describe('generateAndSaveExercises', () => {
  it('insere exercícios no banco e retorna os dados salvos quando a IA responde corretamente', async () => {
    // given
    arrangeGeneration([rawExercise])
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

  it('lança AiResponseError 502 sem gravar nada quando a IA retorna um objeto sem a lista de questões', async () => {
    // given
    mockGenerate.mockResolvedValueOnce(JSON.stringify({ not: 'an array' }))
    // when / then
    await expect(generateAndSaveExercises(baseParams))
      .rejects.toMatchObject({ name: 'AiResponseError', statusCode: 502, failure: 'invalid' })
    expect(mockFrom).not.toHaveBeenCalledWith('exercises')
  })

  it.each([
    ['sem alternativas',             { ...rawExercise, options: null }],
    ['com gabarito fora das opções', { ...rawExercise, answer: 'd' }],
    ['sem enunciado',                { ...rawExercise, question: undefined }],
  ])('lança AiResponseError 502 sem gravar nada quando a questão vem %s', async (_label, malformed) => {
    // given
    mockGenerate.mockResolvedValueOnce(generatedJson([malformed]))
    // when / then
    await expect(generateAndSaveExercises(baseParams))
      .rejects.toMatchObject({ name: 'AiResponseError', statusCode: 502, failure: 'invalid' })
    expect(mockFrom).not.toHaveBeenCalledWith('exercises')
  })

  it('recusa mais questões que as pedidas', async () => {
    // given: pediu 1, veio 2
    mockGenerate.mockResolvedValueOnce(generatedJson([rawExercise, rawExercise]))
    // when / then
    await expect(generateAndSaveExercises({ ...baseParams, count: 1 }))
      .rejects.toMatchObject({ name: 'AiResponseError', failure: 'invalid' })
    expect(mockFrom).not.toHaveBeenCalledWith('exercises')
  })

  it('normaliza tipo inválido para `conceitual`', async () => {
    // given
    const exerciseComTipoInvalido = { ...rawExercise, type: 'tipo_inexistente' }
    arrangeGeneration([exerciseComTipoInvalido])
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
    arrangeGeneration([rawExercise])
    mockChain.then = vi.fn(
      (ok?: (v: { data: unknown; error: unknown }) => unknown) =>
        Promise.resolve({ data: null, error: { message: 'insert error' } }).then(ok)
    )
    // when / then
    await expect(generateAndSaveExercises(baseParams)).rejects.toMatchObject({ message: 'insert error' })
  })
})


// ── Contexto da disciplina, embaralhamento e revisão ─────────────────────────

// Captura as linhas gravadas em `exercises` e, à parte, a linha de contagem de `exercise_generation_log`.
const capturingInsert = () => {
  const captured: { rows: Array<Record<string, unknown>>; requestLog: unknown[] } = { rows: [], requestLog: [] }
  let table = ''
  mockFrom.mockImplementation((name?: string) => { table = name ?? ''; return mockChain })
  mockChain.insert = vi.fn((rows: Array<Record<string, unknown>>) => {
    if (table === 'exercise_generation_log') captured.requestLog.push(rows)
    else captured.rows = rows
    return mockChain
  })
  mockChain.then = vi.fn((ok?: (v: { data: unknown; error: unknown }) => unknown) =>
    Promise.resolve({ data: captured.rows.map((row, index) => ({ ...savedExercise, ...row, id: `ex-${index}` })), error: null }).then(ok))
  return captured
}

const mc = (label: string, wrong = 3) => ({
  question: `Pergunta ${label}`,
  options: [{ key: 'a', text: `certa ${label}` }, ...Array.from({ length: wrong }, (_, index) => ({ key: (['b', 'c', 'd'] as const)[index], text: `errada ${index} ${label}` }))],
  answer: 'a', explanation: 'Explicação', type: 'conceitual', scaffolded_hint: 'Dica',
})

describe('generateAndSaveExercises — contexto da disciplina', () => {
  it('lê o contexto do plano do próprio usuário', async () => {
    arrangeGeneration([rawExercise]); capturingInsert()
    await generateAndSaveExercises(baseParams)
    expect(mockFrom).toHaveBeenCalledWith('plans')
    expect(mockChain.eq).toHaveBeenCalledWith('id', 'plan-1')
    expect(mockChain.eq).toHaveBeenCalledWith('user_id', 'u1')
  })

  it('manda ementa, bibliografia, pré-requisitos e objetivo do aluno na geração', async () => {
    arrangeGeneration([rawExercise]); capturingInsert()
    await generateAndSaveExercises(baseParams)
    const [, generationPrompt] = mockGenerate.mock.calls[0]
    for (const expected of ['Limites, derivadas e integrais', 'STEWART, J. Cálculo', 'Pré-cálculo', 'Passar na prova final'])
      expect(generationPrompt).toContain(expected)
  })

  it('plano sem ementa nem bibliografia ainda gera (contexto opcional)', async () => {
    mockChain.maybeSingle = vi.fn().mockResolvedValue({ data: { application_context: null, subjects: { name: 'X', course: null, description: null, raw_text: null, topics: [], bibliography: [], prerequisites: [] } }, error: null })
    arrangeGeneration([rawExercise]); capturingInsert()
    await expect(generateAndSaveExercises(baseParams)).resolves.toHaveLength(1)
  })

  it('plano sem disciplina vinculada ainda gera', async () => {
    mockChain.maybeSingle = vi.fn().mockResolvedValue({ data: { application_context: null, subjects: null }, error: null })
    arrangeGeneration([rawExercise]); capturingInsert()
    await expect(generateAndSaveExercises(baseParams)).resolves.toHaveLength(1)
  })

  it('lança 404 quando o plano não existe para o usuário, sem chamar a IA', async () => {
    mockChain.maybeSingle = vi.fn().mockResolvedValue({ data: null, error: null })
    await expect(generateAndSaveExercises(baseParams)).rejects.toMatchObject({ statusCode: 404 })
    expect(mockGenerate).not.toHaveBeenCalled()
  })

  it('propaga o erro do banco ao ler o contexto, sem chamar a IA', async () => {
    mockChain.maybeSingle = vi.fn().mockResolvedValue({ data: null, error: { message: 'db down' } })
    await expect(generateAndSaveExercises(baseParams)).rejects.toMatchObject({ message: 'db down' })
    expect(mockGenerate).not.toHaveBeenCalled()
  })
})

describe('generateAndSaveExercises — posição da resposta', () => {
  it('a correta não fica previsivelmente na primeira posição e o gabarito acompanha a troca', async () => {
    const batch = [mc('1'), mc('2'), mc('3'), mc('4')]
    arrangeGeneration(batch)
    const captured = capturingInsert()
    await generateAndSaveExercises({ ...baseParams, count: 4 })

    const positions = captured.rows.map(row => (row.options as Array<{ key: string }>).findIndex(option => option.key === row.answer))
    expect(new Set(positions).size).toBe(4)
    captured.rows.forEach((row, index) => {
      const options = row.options as Array<{ key: string; text: string }>
      expect(options.find(option => option.key === row.answer)?.text).toBe(`certa ${index + 1}`)
    })
  })
})

describe('generateAndSaveExercises — registro de uso', () => {
  it('rotula a geração e a revisão e informa usuário e plano', async () => {
    arrangeGeneration([mc('boa')]); capturingInsert()
    await generateAndSaveExercises(baseParams)
    const usage = { userId: 'u1', planId: 'plan-1' }
    expect(mockGenerate.mock.calls[0][3]).toEqual({ operation: 'exercises:generate', ...usage })
    expect(mockGenerate.mock.calls[1][3]).toEqual({ operation: 'exercises:review', ...usage })
  })

  it('registra quantas questões foram pedidas, geradas, descartadas pelo código, reprovadas e aceitas', async () => {
    const withGiveaway = { ...mc('dica'), options: [{ key: 'a', text: 'igual' }, { key: 'b', text: 'igual' }, { key: 'c', text: 'outra' }, { key: 'd', text: 'mais uma' }] }
    arrangeGeneration([mc('boa'), mc('fraca'), withGiveaway], reviewJson([{ index: 0, approve: true }, { index: 1, approve: false }]))
    const captured = capturingInsert()
    await generateAndSaveExercises({ ...baseParams, count: 3 })
    await vi.waitFor(() => expect(captured.requestLog).toHaveLength(1))
    expect(captured.requestLog[0]).toEqual({
      user_id: 'u1', plan_id: 'plan-1', requested: 3, generated: 3,
      dropped_by_checks: 1, rejected_by_review: 1, accepted: 1,
    })
  })

  it('registra também a requisição em que o revisor reprova tudo', async () => {
    arrangeGeneration([mc('1')], reviewJson([{ index: 0, approve: false }]))
    const captured = capturingInsert()
    await expect(generateAndSaveExercises(baseParams)).rejects.toMatchObject({ statusCode: 502 })
    await vi.waitFor(() => expect(captured.requestLog).toHaveLength(1))
    expect(captured.requestLog[0]).toMatchObject({ generated: 1, dropped_by_checks: 0, rejected_by_review: 1, accepted: 0 })
  })
})

describe('generateAndSaveExercises — revisão da qualidade', () => {
  it('descarta a questão fraca reprovada pelo revisor e grava só as aprovadas', async () => {
    arrangeGeneration([mc('boa'), mc('fraca')], reviewJson([{ index: 0, approve: true }, { index: 1, approve: false, reason: 'trivial' }]))
    const captured = capturingInsert()
    const result = await generateAndSaveExercises({ ...baseParams, count: 2 })
    expect(captured.rows).toHaveLength(1)
    expect(captured.rows[0].question).toBe('Pergunta boa')
    expect(result).toHaveLength(1)
  })

  it('o revisor recebe as questões, o gabarito e o contexto da disciplina', async () => {
    arrangeGeneration([mc('boa')]); capturingInsert()
    await generateAndSaveExercises(baseParams)
    expect(mockGenerate).toHaveBeenCalledTimes(2)
    const [, reviewPrompt] = mockGenerate.mock.calls[1]
    expect(reviewPrompt).toContain('Pergunta boa')
    expect(reviewPrompt).toContain('Limites, derivadas e integrais')
    expect(reviewPrompt).toMatch(/gabarito: [a-d]/i)
  })

  it('se o revisor reprova todas, falha com 502 sem gravar nada', async () => {
    arrangeGeneration([mc('1'), mc('2')], reviewJson([{ index: 0, approve: false }, { index: 1, approve: false }]))
    await expect(generateAndSaveExercises({ ...baseParams, count: 2 }))
      .rejects.toMatchObject({ name: 'AiResponseError', statusCode: 502 })
    expect(mockFrom).not.toHaveBeenCalledWith('exercises')
  })

  it('resposta do revisor fora do formato falha com 502 sem gravar nada', async () => {
    arrangeGeneration([mc('1')], 'isto não é json')
    await expect(generateAndSaveExercises(baseParams)).rejects.toMatchObject({ name: 'AiResponseError', statusCode: 502 })
    expect(mockFrom).not.toHaveBeenCalledWith('exercises')
  })

  it('erro de rede no revisor é propagado (a chamada é estornada pela rota)', async () => {
    mockGenerate.mockResolvedValueOnce(generatedJson([mc('1')])).mockRejectedValueOnce(new Error('rede'))
    await expect(generateAndSaveExercises(baseParams)).rejects.toThrow('rede')
    expect(mockFrom).not.toHaveBeenCalledWith('exercises')
  })

  it('descarta antes do revisor a questão com pista óbvia e não paga revisão por ela', async () => {
    const giveaway = { ...mc('pista'), options: [
      { key: 'a', text: 'Padrão que separa a construção de um objeto complexo de sua representação, permitindo criar diferentes representações pelo mesmo processo' },
      { key: 'b', text: 'Singleton' }, { key: 'c', text: 'Observer' }, { key: 'd', text: 'Facade' },
    ] }
    arrangeGeneration([giveaway, mc('boa')], reviewJson([{ index: 0, approve: true }]))
    const captured = capturingInsert()
    await generateAndSaveExercises({ ...baseParams, count: 2 })
    expect(captured.rows.map(row => row.question)).toEqual(['Pergunta boa'])
    const [, reviewPrompt] = mockGenerate.mock.calls[1]
    expect(reviewPrompt).not.toContain('Pergunta pista')
  })

  it('se só restam questões com pista óbvia, falha com 502 sem chamar o revisor', async () => {
    const giveaway = { ...mc('pista'), options: [
      { key: 'a', text: 'Resposta correta muito longa e detalhada que destoa de todas as outras alternativas do enunciado' },
      { key: 'b', text: 'Não' }, { key: 'c', text: 'Talvez' }, { key: 'd', text: 'Sim' },
    ] }
    mockGenerate.mockResolvedValueOnce(generatedJson([giveaway]))
    await expect(generateAndSaveExercises(baseParams)).rejects.toMatchObject({ name: 'AiResponseError', statusCode: 502 })
    expect(mockGenerate).toHaveBeenCalledTimes(1)
  })

  it('questão metacognitiva (sem alternativas) passa pelo revisor e é gravada', async () => {
    const open = { question: 'O que ainda não ficou claro?', options: null, answer: null, type: 'metacognitiva', explanation: '', scaffolded_hint: null }
    arrangeGeneration([open]); const captured = capturingInsert()
    await generateAndSaveExercises(baseParams)
    expect(captured.rows[0].type).toBe('metacognitiva')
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
