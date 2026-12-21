import { EXERCISE_OPTION_KEYS } from '@educarseia/types'
import type { GeneratedExercise } from './ai-output'

// Regras de qualidade dos exercícios que não precisam de IA: ficam em código para valer
// sempre, mesmo quando o modelo ignora a instrução.

export type RandomSource = () => number

export type Giveaway = 'duplicate-options' | 'correct-option-much-longer' | 'all-of-the-above'

const MIN_LONG_CORRECT_CHARS = 40
const GIVEAWAY_LENGTH_RATIO  = 2

// Haladyna et al. (2002): "Avoid All-of-the-above" (none-of-the-above is only "use carefully", so it is not blocked).
const ALL_OF_THE_ABOVE = /(?<![\p{L}])todas\s+(as\s+)?(anteriores|alternativas|opções|acima)(?![\p{L}])/iu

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

  if (exercise.options.some(option => ALL_OF_THE_ABOVE.test(option.text))) giveaways.push('all-of-the-above')

  return giveaways
}
