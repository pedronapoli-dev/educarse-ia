import { generate } from '../lib/anthropic'
import { parseGeneratedExercises } from '../lib/ai-output'
import { supabase } from '../lib/supabase'
import { DEFAULT_EXERCISE_COUNT, GENERATE_EXERCISES_SYSTEM, generateExercisesPrompt } from '../lib/prompts'
import type { Exercise } from '@educarseia/types'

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
  return data
}

export const answerExercise = async (userId: string, exerciseId: string, userAnswer: string) => {
  const { data, error } = await supabase
    .from('exercises')
    .update({ user_answer: userAnswer, answered_at: new Date().toISOString() })
    .eq('id', exerciseId).eq('user_id', userId).select().single()
  if (error) throw error
  return data as Exercise
}
