/**
 * Unit tests for apps/api/src/lib/ai-output.ts
 *
 * The model's JSON is checked at runtime before anything is saved: a plan the UI
 * cannot render or an exercise without a usable answer key becomes an
 * AiResponseError (502, failure 'invalid') instead of a 500 later or a broken row.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { parseGeneratedPlan, parseGeneratedExercises, parseExerciseReview } from '../ai-output'
import { AiResponseError } from '../ai-response-error'

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})

// ── Fixtures ──────────────────────────────────────────────────────────────────

const validDay = {
  day: 1, topic: 'Limites', duration_minutes: 60, type: 'teoria', priority: 'alta', completed: false,
}

const validWeek = { week: 1, focus: 'Fundamentos de limites', days: [validDay] }

const validPlan = { title: 'Plano de Cálculo I', total_weeks: 1, schedule: [validWeek] }

const planLimits = { maxWeeks: 4, maxDaysPerWeek: 5 }

const expectInvalid = (run: () => unknown): void => {
  let failure: unknown
  try { run() } catch (error: unknown) { failure = error }
  expect(failure).toBeInstanceOf(AiResponseError)
  expect(failure).toMatchObject({ statusCode: 502, failure: 'invalid' })
}

const planWith = (overrides: Record<string, unknown>): string => JSON.stringify({ ...validPlan, ...overrides })
const planWithDay = (day: Record<string, unknown>): string =>
  planWith({ schedule: [{ ...validWeek, days: [day] }] })

// ── parseGeneratedPlan ────────────────────────────────────────────────────────

describe('parseGeneratedPlan', () => {
  it('aceita um plano válido e devolve o cronograma tipado', () => {
    const plan = parseGeneratedPlan(JSON.stringify(validPlan), planLimits)
    expect(plan.title).toBe('Plano de Cálculo I')
    expect(plan.schedule).toEqual([{ ...validWeek, days: [validDay] }])
  })

  it('renumera semanas e dias a partir de 1 e deriva total_weeks do cronograma', () => {
    const raw = planWith({
      total_weeks: 9,
      schedule: [
        { ...validWeek, week: 5, days: [{ ...validDay, day: 10 }, { ...validDay, day: 10 }] },
        { ...validWeek, week: 5, days: [{ ...validDay, day: 3 }] },
      ],
    })
    const plan = parseGeneratedPlan(raw, planLimits)
    expect(plan.total_weeks).toBe(2)
    expect(plan.schedule.map(week => week.week)).toEqual([1, 2])
    expect(plan.schedule[0].days.map(day => day.day)).toEqual([1, 2])
    expect(plan.schedule[1].days.map(day => day.day)).toEqual([1])
  })

  it('marca toda sessão como não concluída, seja qual for o valor da IA', () => {
    const plan = parseGeneratedPlan(planWithDay({ ...validDay, completed: true }), planLimits)
    expect(plan.schedule[0].days[0].completed).toBe(false)
  })

  it('mantém campos pedagógicos opcionais válidos e descarta os inválidos', () => {
    const raw = planWith({ schedule: [{
      ...validWeek, module: 'Fundamentos', scaffolding_level: 'extremo', zdp_focus: 42,
      days: [{
        ...validDay, bloom_level: 'aplicar', mastery_criteria: 'Resolve 3 limites', review_of: ['Funções', 7],
        scaffolding_level: 'alto', autonomous: 'sim', real_context: null, tip: 'Use exemplos',
      }],
    }] })
    const [week] = parseGeneratedPlan(raw, planLimits).schedule
    expect(week.module).toBe('Fundamentos')
    expect(week).not.toHaveProperty('scaffolding_level')
    expect(week).not.toHaveProperty('zdp_focus')
    expect(week.days[0]).toMatchObject({
      bloom_level: 'aplicar', mastery_criteria: 'Resolve 3 limites', scaffolding_level: 'alto', tip: 'Use exemplos',
    })
    expect(week.days[0]).not.toHaveProperty('review_of')
    expect(week.days[0]).not.toHaveProperty('autonomous')
    expect(week.days[0]).not.toHaveProperty('real_context')
  })

  it('recusa texto que não é JSON', () => {
    expectInvalid(() => parseGeneratedPlan('isto não é json', planLimits))
  })

  it('recusa resposta sem schedule', () => {
    expectInvalid(() => parseGeneratedPlan(JSON.stringify({ title: 'Plano', total_weeks: 1 }), planLimits))
  })

  it('recusa schedule vazio', () => {
    expectInvalid(() => parseGeneratedPlan(planWith({ schedule: [] }), planLimits))
  })

  it('recusa plano sem título', () => {
    expectInvalid(() => parseGeneratedPlan(planWith({ title: '   ' }), planLimits))
  })

  it('recusa semana sem days', () => {
    expectInvalid(() => parseGeneratedPlan(planWith({ schedule: [{ week: 1, focus: 'Limites' }] }), planLimits))
  })

  it('recusa semana com days vazio', () => {
    expectInvalid(() => parseGeneratedPlan(planWith({ schedule: [{ ...validWeek, days: [] }] }), planLimits))
  })

  it('recusa mais semanas que o pedido', () => {
    const schedule = Array.from({ length: planLimits.maxWeeks + 1 }, () => validWeek)
    expectInvalid(() => parseGeneratedPlan(planWith({ schedule }), planLimits))
  })

  it('recusa mais dias por semana que a disponibilidade do aluno', () => {
    const days = Array.from({ length: planLimits.maxDaysPerWeek + 1 }, () => validDay)
    expectInvalid(() => parseGeneratedPlan(planWith({ schedule: [{ ...validWeek, days }] }), planLimits))
  })

  it.each([
    ['sem tópico',            { ...validDay, topic: '' }],
    ['tipo desconhecido',     { ...validDay, type: 'pratica' }],
    ['prioridade ausente',    { ...validDay, priority: undefined }],
    ['duração não numérica',  { ...validDay, duration_minutes: '60' }],
    ['duração zero',          { ...validDay, duration_minutes: 0 }],
    ['duração acima de 12 h', { ...validDay, duration_minutes: 721 }],
  ])('recusa sessão %s', (_label, day) => {
    expectInvalid(() => parseGeneratedPlan(planWithDay(day), planLimits))
  })
})

// ── parseGeneratedExercises ───────────────────────────────────────────────────

const multipleChoice = {
  question:        'O que é uma derivada?',
  options:         [{ key: 'a', text: 'Taxa de variação' }, { key: 'b', text: 'Área sob a curva' }],
  answer:          'a',
  explanation:     'Mede a taxa de variação instantânea.',
  type:            'conceitual',
  scaffolded_hint: 'Pense em velocidade.',
}

const openQuestion = {
  question: 'O que ainda não está claro para você sobre derivadas?',
  options:  null,
  answer:   null,
  type:     'metacognitiva',
}

const exerciseLimits = { maxCount: 3 }

const exercisesJson = (...exercises: Record<string, unknown>[]): string => JSON.stringify({ exercises })

describe('parseGeneratedExercises', () => {
  it('aceita questões de múltipla escolha válidas', () => {
    const [exercise] = parseGeneratedExercises(exercisesJson(multipleChoice), exerciseLimits)
    expect(exercise).toEqual({
      question: multipleChoice.question, options: multipleChoice.options, answer: 'a',
      explanation: multipleChoice.explanation, type: 'conceitual', scaffolded_hint: 'Pense em velocidade.',
    })
  })

  it('aceita questão metacognitiva aberta sem alternativas nem gabarito', () => {
    const [exercise] = parseGeneratedExercises(exercisesJson(openQuestion), exerciseLimits)
    expect(exercise).toEqual({
      question: openQuestion.question, options: [], answer: '', explanation: '', type: 'metacognitiva', scaffolded_hint: null,
    })
  })

  it('usa conceitual quando o tipo de uma questão com alternativas é desconhecido', () => {
    const [exercise] = parseGeneratedExercises(exercisesJson({ ...multipleChoice, type: 'outro' }), exerciseLimits)
    expect(exercise.type).toBe('conceitual')
  })

  it('recusa resposta que não é uma lista', () => {
    expectInvalid(() => parseGeneratedExercises(JSON.stringify([multipleChoice]), exerciseLimits))
  })

  it('recusa lista vazia', () => {
    expectInvalid(() => parseGeneratedExercises(exercisesJson(), exerciseLimits))
  })

  it('recusa mais questões que as pedidas', () => {
    const exercises = Array.from({ length: exerciseLimits.maxCount + 1 }, () => multipleChoice)
    expectInvalid(() => parseGeneratedExercises(exercisesJson(...exercises), exerciseLimits))
  })

  it.each([
    ['sem enunciado',                    { ...multipleChoice, question: '' }],
    ['de múltipla escolha sem opções',   { ...multipleChoice, options: null }],
    ['com uma única alternativa',        { ...multipleChoice, options: [{ key: 'a', text: 'Só esta' }] }],
    ['com chave fora de a-d',            { ...multipleChoice, options: [{ key: 'a', text: 'X' }, { key: 'e', text: 'Y' }] }],
    ['com chaves repetidas',             { ...multipleChoice, options: [{ key: 'a', text: 'X' }, { key: 'a', text: 'Y' }] }],
    ['com alternativa sem texto',        { ...multipleChoice, options: [{ key: 'a', text: 'X' }, { key: 'b', text: '' }] }],
    ['com gabarito que não é alternativa', { ...multipleChoice, answer: 'c' }],
    ['sem gabarito',                     { ...multipleChoice, answer: undefined }],
  ])('recusa questão %s', (_label, exercise) => {
    expectInvalid(() => parseGeneratedExercises(exercisesJson(exercise), exerciseLimits))
  })
})

// ── parseExerciseReview ───────────────────────────────────────────────────────


describe('parseExerciseReview', () => {
  const verdicts = (...items: Array<{ index: number; approve: boolean; reason?: string }>) => JSON.stringify({ verdicts: items })

  it('lê um veredito por questão', () => {
    const result = parseExerciseReview(verdicts({ index: 0, approve: true }, { index: 1, approve: false, reason: 'abstrata' }), 2)
    expect(result).toEqual([{ index: 0, approve: true, reason: null }, { index: 1, approve: false, reason: 'abstrata' }])
  })

  it('ordena por índice quando a IA devolve fora de ordem', () => {
    const result = parseExerciseReview(verdicts({ index: 1, approve: false }, { index: 0, approve: true }), 2)
    expect(result.map(verdict => verdict.index)).toEqual([0, 1])
  })

  it.each([
    ['faltou uma questão',            verdicts({ index: 0, approve: true }), 2],
    ['índice repetido',               verdicts({ index: 0, approve: true }, { index: 0, approve: false }), 2],
    ['índice fora do intervalo',      verdicts({ index: 0, approve: true }, { index: 5, approve: true }), 2],
    ['índice negativo',               verdicts({ index: -1, approve: true }), 1],
    ['approve não booleano',          JSON.stringify({ verdicts: [{ index: 0, approve: 'sim' }] }), 1],
    ['lista vazia',                   '[]', 1],
    ['objeto em vez de lista',        '{"index":0,"approve":true}', 1],
    ['JSON inválido',                 'não é json', 1],
  ])('falha com AiResponseError quando %s', (_label, raw, count) => {
    expect(() => parseExerciseReview(raw, count)).toThrowError(expect.objectContaining({ name: 'AiResponseError', statusCode: 502 }))
  })

  it('descarta motivo que não é texto em vez de falhar', () => {
    const result = parseExerciseReview(JSON.stringify({ verdicts: [{ index: 0, approve: false, reason: 42 }] }), 1)
    expect(result[0].reason).toBeNull()
  })
})
