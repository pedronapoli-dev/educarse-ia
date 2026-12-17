import { generate } from '../lib/anthropic'
import { parseGeneratedExercises } from '../lib/ai-output'
import { supabase } from '../lib/supabase'
import { DEFAULT_EXERCISE_COUNT, GENERATE_EXERCISES_SYSTEM, generateExercisesPrompt } from '../lib/prompts'
import { PublicError } from '../lib/public-error'
import { toStudentExercise } from '../lib/student-exercise'
import type { Exercise, ExerciseAnswerResult } from '@educarseia/types'

export const generateAndSaveExercises = async (params: {
  userId: string; planId: string; topic: string
  subjectName: string; course?: string; count?: number; bloomLevel?: string
  planPhase?: 'inicial' | 'intermediaria' | 'final'
}) => {
  const response = await generate(
    GENERATE_EXERCISES_SYSTEM,
    generateExercisesPrompt({ topic: params.topic, subjectName: params.subjectName, course: params.course, count: params.count, bloomLevel: params.bloomLevel, planPhase: params.planPhase }),
    2048
  )
  // Checked before saving: a malformed list is a 502 and the AI call is not refunded (it was billed).
  const exercises = parseGeneratedExercises(response, { maxCount: params.count ?? DEFAULT_EXERCISE_COUNT })

  const rows = exercises.map((exercise) => ({
    user_id: params.userId,
    plan_id: params.planId,
    topic:   params.topic,
    ...exercise,
  }))
  const { data, error } = await supabase.from('exercises').insert(rows).select()
  if (error) throw error
  return (data as Exercise[]).map(toStudentExercise)
}

const ANSWER_COLUMNS = 'answer, explanation, user_answer'

type SavedAnswer = Pick<Exercise, 'answer' | 'explanation' | 'user_answer'>

const toAnswerResult = ({ answer, explanation, user_answer }: SavedAnswer): ExerciseAnswerResult => {
  if (!user_answer) throw new Error('Exercício sem resposta salva.')
  return { user_answer, correct: user_answer === answer, answer, explanation }
}

// Only the first answer is saved: once the key is revealed, answering again
// would record a known answer and inflate the accuracy used by check-ins.
// A repeated call (retry or second tab) gets the saved result back.
export const answerExercise = async (userId: string, exerciseId: string, userAnswer: string): Promise<ExerciseAnswerResult> => {
  const { data: firstAnswer, error } = await supabase
    .from('exercises')
    .update({ user_answer: userAnswer, answered_at: new Date().toISOString() })
    .eq('id', exerciseId).eq('user_id', userId).is('user_answer', null)
    .select(ANSWER_COLUMNS).maybeSingle<SavedAnswer>()
  if (error) throw error
  if (firstAnswer) return toAnswerResult(firstAnswer)

  const { data: savedAnswer, error: readError } = await supabase
    .from('exercises')
    .select(ANSWER_COLUMNS)
    .eq('id', exerciseId).eq('user_id', userId).maybeSingle<SavedAnswer>()
  if (readError) throw readError
  if (!savedAnswer) throw new PublicError(404, 'Exercício não encontrado.')
  return toAnswerResult(savedAnswer)
}
