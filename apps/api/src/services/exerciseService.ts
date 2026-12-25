import { generate } from '../lib/anthropic'
import type { UsageContext } from '../lib/anthropic'
import { AiResponseError } from '../lib/ai-response-error'
import { EXERCISES_SCHEMA, EXERCISE_REVIEW_SCHEMA, parseExerciseReview, parseGeneratedExercises } from '../lib/ai-output'
import type { GeneratedExercise } from '../lib/ai-output'
import { balanceCorrectPositions, findGiveaways } from '../lib/exercise-quality'
import { supabase } from '../lib/supabase'
import {
  DEFAULT_EXERCISE_COUNT, GENERATE_EXERCISES_SYSTEM, REVIEW_EXERCISES_SYSTEM,
  generateExercisesPrompt, reviewExercisesPrompt,
} from '../lib/prompts'
import type { ExerciseContext } from '../lib/prompts'
import { PublicError } from '../lib/public-error'
import { toStudentExercise } from '../lib/student-exercise'
import type { Exercise, ExerciseAnswerResult } from '@educarseia/types'

const GENERATION_MAX_TOKENS = 3_072
const REVIEW_MAX_TOKENS     = 1_024

interface PlanContextRow {
  application_context: string | null
  subjects: {
    name:          string
    course:        string | null
    description:   string | null
    raw_text:      string | null
    topics:        string[] | null
    bibliography:  string[] | null
    prerequisites: string[] | null
  } | null
}

// Ementa, bibliografia, pré-requisitos e objetivo vêm do banco (não do cliente) e são sempre
// filtrados pelo dono do plano.
const loadExerciseContext = async (userId: string, planId: string): Promise<{ context: ExerciseContext; course?: string }> => {
  const { data, error } = await supabase
    .from('plans')
    .select('application_context, subjects(name, course, description, raw_text, topics, bibliography, prerequisites)')
    .eq('id', planId).eq('user_id', userId)
    .maybeSingle<PlanContextRow>()
  if (error) throw error
  if (!data) throw new PublicError(404, 'Plano não encontrado.')

  const subject = data.subjects
  return {
    course: subject?.course ?? undefined,
    context: {
      ementa:        subject?.raw_text ?? subject?.description,
      topics:        subject?.topics ?? [],
      bibliography:  subject?.bibliography ?? [],
      prerequisites: subject?.prerequisites ?? [],
      studentGoal:   data.application_context,
    },
  }
}

interface ExerciseRequestCounts {
  requested: number; generated: number
  dropped_by_checks: number; rejected_by_review: number; accepted: number
}

// Per-request funnel (asked → generated → dropped by code → rejected by the reviewer → saved):
// the accept rate and the cost per accepted question come from here. Never blocks the response.
const recordExerciseRequest = (params: { userId: string; planId: string }, counts: ExerciseRequestCounts): void => {
  supabase.from('exercise_generation_log')
    .insert({ user_id: params.userId, plan_id: params.planId, ...counts })
    .then(
      ({ error }) => { if (error) console.warn('[AI] exercise request log DB error:', error.message) },
      (err: unknown) => { console.warn('[AI] exercise request log insert failed:', err) },
    )
}

// Segunda passada: um revisor barra questões fáceis, abstratas ou com distratores óbvios.
const keepApproved = async (
  exercises: GeneratedExercise[],
  prompt: { topic: string; subjectName: string; course?: string; context: ExerciseContext },
  usage: UsageContext,
): Promise<GeneratedExercise[]> => {
  const response = await generate(
    REVIEW_EXERCISES_SYSTEM,
    reviewExercisesPrompt({ ...prompt, questions: exercises.map(({ question, options, answer }) => ({ question, options, answer })) }),
    REVIEW_MAX_TOKENS,
    usage,
    EXERCISE_REVIEW_SCHEMA,
  )
  const verdicts = parseExerciseReview(response, exercises.length)
  for (const { index, approve, reason } of verdicts)
    if (!approve) console.warn(`[AI] exercise rejected by review — #${index}: ${reason ?? 'no reason given'}`)
  return exercises.filter((_, index) => verdicts[index].approve)
}

export const generateAndSaveExercises = async (params: {
  userId: string; planId: string; topic: string
  subjectName: string; course?: string; count?: number; bloomLevel?: string
  planPhase?: 'inicial' | 'intermediaria' | 'final'
}) => {
  const { context, course: subjectCourse } = await loadExerciseContext(params.userId, params.planId)
  const course = params.course ?? subjectCourse

  const identity = { userId: params.userId, planId: params.planId }
  const requested = params.count ?? DEFAULT_EXERCISE_COUNT

  const response = await generate(
    GENERATE_EXERCISES_SYSTEM,
    generateExercisesPrompt({ topic: params.topic, subjectName: params.subjectName, course, count: params.count, bloomLevel: params.bloomLevel, planPhase: params.planPhase, context }),
    GENERATION_MAX_TOKENS,
    { operation: 'exercises:generate', ...identity },
    EXERCISES_SCHEMA,
  )
  // Checked before saving: a malformed list is a 502 and the AI call is not refunded (it was billed).
  const generated = parseGeneratedExercises(response, { maxCount: requested })

  const withoutGiveaways = generated.filter(exercise => findGiveaways(exercise).length === 0)
  const droppedByChecks = generated.length - withoutGiveaways.length
  if (withoutGiveaways.length === 0) {
    recordExerciseRequest(identity, { requested, generated: generated.length, dropped_by_checks: droppedByChecks, rejected_by_review: 0, accepted: 0 })
    console.warn('[AI] every generated exercise was rejected by the giveaway checks')
    throw new AiResponseError('invalid', null)
  }

  const balanced = balanceCorrectPositions(withoutGiveaways, Math.random)
  const exercises = await keepApproved(balanced, { topic: params.topic, subjectName: params.subjectName, course, context }, { operation: 'exercises:review', ...identity })
  recordExerciseRequest(identity, {
    requested, generated: generated.length, dropped_by_checks: droppedByChecks,
    rejected_by_review: balanced.length - exercises.length, accepted: exercises.length,
  })
  if (exercises.length === 0) {
    console.warn('[AI] every generated exercise was rejected by the reviewer')
    throw new AiResponseError('invalid', null)
  }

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
