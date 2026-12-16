import { generate } from '../lib/anthropic'
import { supabase } from '../lib/supabase'
import { PlanLimitReachedError } from '../lib/limits'
import { generatePlanPrompt } from '../lib/prompts'
import { routeSkill, inferStudentLevel, inferUrgency } from '../lib/skillRouter'
import { calculateReviewSchedule } from '../lib/mcp/spacedRepTools'
import { searchYoutubeEducation }  from '../lib/mcp/resourceTools'
import type { ScheduleWeek } from '@educarseia/types'

export interface PlanInput {
  userId:               string
  subjectId:            string
  maxPlans:             number | null   // null = ilimitado; conferido de novo na gravação
  hoursPerDay:          number
  daysPerWeek:          number
  examDate?:            string
  course?:              string
  // Optional student profile — enables router-based personalization
  priorKnowledgeLevel?: number    // 0-10
  learningFormats?:     string[]
  applicationContext?:  string
  // MCP enrichments (opt-in flags)
  enableSm2?:     boolean   // SM-2 adaptive review intervals instead of fixed +1/+3/+7/+21
  enableYoutube?: boolean   // Pre-fetch 1 YouTube URL for the main topic tip field
}

const MAX_PLAN_WEEKS = 12

function calcTotalWeeks(topics: string[], examDate?: string, daysPerWeek = 5): number {
  if (examDate) {
    const diffMs = new Date(examDate).getTime() - Date.now()
    return Math.min(MAX_PLAN_WEEKS, Math.max(1, Math.ceil(diffMs / (7 * 24 * 60 * 60 * 1000))))
  }
  return Math.min(MAX_PLAN_WEEKS, Math.max(2, Math.ceil(topics.length / (daysPerWeek * 2))))
}

// Compute output token budget proportional to plan size.
// Each session generates ~350 tokens (topic, tip, mastery_criteria, bloom fields, JSON overhead).
// 1.4× safety buffer; floor at 8192; ceiling at 60000 (model output limit).
function calcMaxTokens(totalWeeks: number, daysPerWeek: number): number {
  const totalSessions = totalWeeks * daysPerWeek
  const estimate = totalSessions * 350 + totalWeeks * 80 + 500
  return Math.min(Math.max(Math.ceil(estimate * 1.4), 8_192), 60_000)
}

// Build SM-2 context string for prompt injection.
// Called pre-generation — zero extra LLM tokens.
function buildSm2Context(topics: string[]): string {
  if (topics.length === 0) return ''
  const today = new Date().toISOString().split('T')[0]
  const schedule = calculateReviewSchedule({
    topics: topics.slice(0, 10).map(t => ({ topic: t, study_date: today, difficulty_hint: 'medio' })),
  })
  const lines = schedule.map(r => {
    const intervals = r.review_dates.map(d =>
      `+${Math.round((new Date(d).getTime() - new Date(today).getTime()) / 86_400_000)}d`
    ).join(', ')
    return `- ${r.topic}: ${intervals} (fator de facilidade: ${r.ease_factor})`
  }).join('\n')
  return `\nREVISÃO ESPAÇADA SM-2 (substitui intervalos fixos — use estes):\n${lines}`
}

// Pre-fetch 1 YouTube result for the primary topic and return as prompt context.
// Gracefully returns '' if YOUTUBE_API_KEY is absent or the request fails.
async function buildYoutubeContext(subjectName: string, mainTopic: string): Promise<string> {
  if (!process.env.YOUTUBE_API_KEY) return ''
  const results = await searchYoutubeEducation({ query: `${subjectName} ${mainTopic}`, max_results: 1 })
  if (results.length === 0) return ''
  const r = results[0]
  return `\nRECURSO SUGERIDO: Para o tópico "${mainTopic}", use no campo "tip" da primeira sessão: "${r.title}" — ${r.url} (${r.channel})`
}

export async function generateAndSavePlan(input: PlanInput) {
  const { data: subject, error } = await supabase
    .from('subjects').select('*').eq('id', input.subjectId).eq('user_id', input.userId).single()
  if (error || !subject) throw new Error('Ementa não encontrada')

  const topics        = (subject.topics as string[]) ?? []
  const totalWeeks    = calcTotalWeeks(topics, input.examDate, input.daysPerWeek)
  const totalSessions = totalWeeks * input.daysPerWeek
  const maxTokens     = calcMaxTokens(totalWeeks, input.daysPerWeek)
  const concise       = totalSessions > 30

  // Route to the correct plan variant based on student context
  const studentLevel = input.priorKnowledgeLevel !== undefined
    ? inferStudentLevel(input.priorKnowledgeLevel)
    : undefined
  const urgency = inferUrgency(input.examDate)
  const { systemPrompt } = routeSkill({ skill: 'generate-plan', studentLevel, urgency })

  // Pre-compute MCP enrichments (no extra LLM calls — injected as prompt context)
  const [sm2Context, youtubeContext] = await Promise.all([
    input.enableSm2 ? buildSm2Context(topics) : '',
    input.enableYoutube ? buildYoutubeContext(subject.name, topics[0] ?? subject.name) : '',
  ])

  const userPrompt = generatePlanPrompt({
    subjectName: subject.name, topics,
    hoursPerDay: input.hoursPerDay, daysPerWeek: input.daysPerWeek,
    totalWeeks, examDate: input.examDate, course: input.course ?? subject.course,
    priorKnowledgeLevel: input.priorKnowledgeLevel,
    learningFormats: input.learningFormats,
    applicationContext: input.applicationContext,
    studentLevel, urgency, concise,
  }) + sm2Context + youtubeContext

  const response = await generate(systemPrompt, userPrompt, maxTokens)

  let generatedPlan: { title: string; total_weeks: number; schedule: ScheduleWeek[] }
  try { generatedPlan = JSON.parse(response) }
  catch { throw new Error('Falha ao parsear plano da IA. Tente novamente.') }

  // Normalize week and day numbers — LLM occasionally produces duplicates
  generatedPlan.schedule = generatedPlan.schedule.map((week, weekIndex) => ({
    ...week,
    week: weekIndex + 1,
    days: week.days.map((day, dayIndex) => ({ ...day, day: dayIndex + 1 })),
  }))

  // A contagem e a gravação acontecem juntas no Postgres: a verificação feita antes da
  // IA não segura requisições simultâneas do mesmo aluno.
  const { data: plan, error: planError } = await supabase
    .rpc('create_plan_within_limit', {
      p_user_id:             input.userId,
      p_limit:               input.maxPlans,
      p_subject_id:          input.subjectId,
      p_title:               generatedPlan.title,
      p_hours_per_day:       input.hoursPerDay,
      p_days_per_week:       input.daysPerWeek,
      p_exam_date:           input.examDate ?? null,
      p_total_weeks:         generatedPlan.total_weeks,
      p_schedule:            generatedPlan.schedule,
      p_application_context: input.applicationContext ?? null,
    })
    .maybeSingle()
  if (planError) throw planError
  if (!plan) throw new PlanLimitReachedError(input.maxPlans as number)

  return plan
}

export type SessionCompletionOutcome = 'completed' | 'plan_not_found' | 'session_not_found'

const SESSION_COMPLETION_OUTCOMES: readonly SessionCompletionOutcome[] = ['completed', 'plan_not_found', 'session_not_found']

const isSessionCompletionOutcome = (value: unknown): value is SessionCompletionOutcome =>
  typeof value === 'string' && (SESSION_COMPLETION_OUTCOMES as readonly string[]).includes(value)

// O cronograma (JSONB) e study_sessions mudam juntos numa transação do Postgres,
// com a linha do plano travada: conclusões simultâneas não se sobrescrevem e
// concluir o mesmo dia de novo não duplica nada.
export const completeSession = async (
  userId: string, planId: string, week: number, day: number, durationActual?: number
): Promise<SessionCompletionOutcome> => {
  const { data, error } = await supabase.rpc('complete_study_session', {
    p_user_id:         userId,
    p_plan_id:         planId,
    p_week:            week,
    p_day:             day,
    p_duration_actual: durationActual ?? null,
  })
  if (error) throw error
  if (!isSessionCompletionOutcome(data)) {
    throw new Error(`complete_study_session retornou um resultado inesperado: ${String(data)}`)
  }
  return data
}
