import { EXERCISE_OPTION_KEYS } from '@educarseia/types'
import type { GeneratedExercise } from './ai-output'

// Regras de qualidade dos exercícios que não precisam de IA: ficam em código para valer
// sempre, mesmo quando o modelo ignora a instrução.

export type RandomSource = () => number

export type Giveaway =
  | 'duplicate-options'
  | 'correct-option-much-longer'
  | 'all-or-none-of-the-above'
  | 'absolute-words-in-distractors'
  | 'answer-in-stem'

const MIN_LONG_CORRECT_CHARS = 40
const GIVEAWAY_LENGTH_RATIO  = 2
// Os limites abaixo são hipóteses de projeto (a regra vem de Haladyna et al., 2002; o número não).
const MIN_ABSOLUTE_DISTRACTORS = 2
const MIN_STEM_ANSWER_CHARS    = 20
const NEAR_DUPLICATE_SIMILARITY = 0.7
const MIN_WORDS_TO_COMPARE      = 5

const ALL_OR_NONE_OF_THE_ABOVE = /(?<![\p{L}])(todas|nenhuma)\s+(as\s+|das\s+)?(anteriores|alternativas|opções|acima)(?![\p{L}])/iu
const ABSOLUTE_WORDS = /(?<![\p{L}])(sempre|nunca|jamais|todos|todas|nenhum|nenhuma|apenas|somente|exclusivamente|totalmente|completamente|absolutamente)(?![\p{L}])/iu

const hasChoices = (exercise: GeneratedExercise): boolean => exercise.options.length >= 2

const shuffled = <T,>(items: readonly T[], random: RandomSource): T[] => {
  const result = [...items]
  for (let last = result.length - 1; last > 0; last--) {
    const pick = Math.floor(random() * (last + 1))
    ;[result[last], result[pick]] = [result[pick], result[last]]
  }
  return result
}

// A correta ocupa posições diferentes dentro do lote (sem repetir enquanto houver posição livre)
// e as demais alternativas são embaralhadas. As letras são refeitas em ordem a–d.
export const balanceCorrectPositions = (exercises: GeneratedExercise[], random: RandomSource): GeneratedExercise[] => {
  const choiceCount = exercises.filter(hasChoices).length
  const maxPositions = EXERCISE_OPTION_KEYS.length
  const cycle = Array.from({ length: Math.ceil(choiceCount / maxPositions) }, () => shuffled(Array.from({ length: maxPositions }, (_, position) => position), random)).flat()
  let nextChoice = 0

  return exercises.map((exercise) => {
    if (!hasChoices(exercise)) return exercise

    const correct = exercise.options.find(option => option.key === exercise.answer)
    if (!correct) return exercise
    const others = shuffled(exercise.options.filter(option => option !== correct), random)

    const target = cycle[nextChoice++] % exercise.options.length
    const ordered = [...others.slice(0, target), correct, ...others.slice(target)]
    const options = ordered.map((option, position) => ({ key: EXERCISE_OPTION_KEYS[position], text: option.text }))
    return { ...exercise, options, answer: EXERCISE_OPTION_KEYS[target] }
  })
}

const normalizeText = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')

// Pistas que dispensam o conhecimento: alternativas repetidas ou a correta muito mais longa.
export const findGiveaways = (exercise: GeneratedExercise): Giveaway[] => {
  if (!hasChoices(exercise)) return []
  const giveaways: Giveaway[] = []

  const normalized = exercise.options.map(option => normalizeText(option.text))
  if (new Set(normalized).size !== normalized.length) giveaways.push('duplicate-options')

  const correct = exercise.options.find(option => option.key === exercise.answer)
  const longestOther = Math.max(...exercise.options.filter(option => option !== correct).map(option => option.text.length))
  if (correct && correct.text.length >= MIN_LONG_CORRECT_CHARS && correct.text.length > GIVEAWAY_LENGTH_RATIO * longestOther)
    giveaways.push('correct-option-much-longer')

  if (exercise.options.some(option => ALL_OR_NONE_OF_THE_ABOVE.test(option.text))) giveaways.push('all-or-none-of-the-above')

  // Quem sabe eliminar "sempre/nunca" acerta sem conhecer o conteúdo: só pesa quando a correta é a única sem eles.
  const absoluteDistractors = exercise.options.filter(option => option !== correct && ABSOLUTE_WORDS.test(option.text))
  if (correct && !ABSOLUTE_WORDS.test(correct.text) && absoluteDistractors.length >= MIN_ABSOLUTE_DISTRACTORS)
    giveaways.push('absolute-words-in-distractors')

  const normalizedCorrect = correct ? normalizeText(correct.text) : ''
  if (normalizedCorrect.length >= MIN_STEM_ANSWER_CHARS && normalizeText(exercise.question).includes(normalizedCorrect))
    giveaways.push('answer-in-stem')

  return giveaways
}

const wordSet = (text: string): Set<string> =>
  new Set(text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(word => word.length > 3))

const similarity = (first: Set<string>, second: Set<string>): number => {
  // Enunciado curto demais não dá base para dizer que duas questões são a mesma.
  if (first.size < MIN_WORDS_TO_COMPARE || second.size < MIN_WORDS_TO_COMPARE) return 0
  const shared = [...first].filter(word => second.has(word)).length
  return shared / (first.size + second.size - shared)
}

// Questões do mesmo lote com enunciado quase igual testam a mesma coisa: fica a primeira.
export const dropNearDuplicates = (exercises: GeneratedExercise[]): GeneratedExercise[] => {
  const kept: { exercise: GeneratedExercise; words: Set<string> }[] = []
  for (const exercise of exercises) {
    const words = wordSet(exercise.question)
    if (kept.every(other => similarity(words, other.words) < NEAR_DUPLICATE_SIMILARITY)) kept.push({ exercise, words })
  }
  return kept.map(({ exercise }) => exercise)
}
