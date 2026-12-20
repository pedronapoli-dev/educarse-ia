import { generate } from '../lib/anthropic'
import { supabase } from '../lib/supabase'
import { PlanLimitReachedError } from '../lib/limits'
import { generatePlanPrompt } from '../lib/prompts'
import { routeSkill, inferStudentLevel, inferUrgency } from '../lib/skillRouter'
import { calculateReviewSchedule } from '../lib/mcp/spacedRepTools'
import { searchYoutubeEducation }  from '../lib/mcp/resourceTools'
import type { YouTubeResult } from '../lib/mcp/resourceTools'
import { parseGeneratedPlan } from '../lib/ai-output'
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
  previousBlocks?:      string[]
  applicationContext?:  string
  // Override explícito; sem ele, o vídeo é buscado quando "videos" está nos formatos de estudo.
  enableYoutube?: boolean
}

const SM2_TOPIC_LIMIT = 10
const MAX_VIDEO_TITLE_CHARS = 120
const VIDEO_FORMAT = 'videos'

// Texto vindo de fora (título de vídeo) entra no prompt e na dica: uma linha só, tamanho limitado.
const toSingleLine = (text: string, maxChars: number): string =>
  text.replace(/\s+/g, ' ').trim().slice(0, maxChars)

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

// SM-2 está sempre ligado: os intervalos são calculados antes da geração e injetados no
// prompt (zero chamadas extras à IA). Tópicos além do limite seguem os intervalos padrão.
function buildSm2Context(topics: string[]): string {
  const considered = topics.slice(0, SM2_TOPIC_LIMIT)
  if (considered.length === 0) return ''
  const today = new Date().toISOString().split('T')[0]
  const schedule = calculateReviewSchedule({
    topics: considered.map(t => ({ topic: t, study_date: today, difficulty_hint: 'medio' })),
  })
  if (schedule.length === 0) return ''
  const lines = schedule.map(r => {
    const intervals = r.review_dates.map(d =>
      `+${Math.round((new Date(d).getTime() - new Date(today).getTime()) / 86_400_000)}d`
    ).join(', ')
    return `- ${r.topic}: ${intervals} (fator de facilidade: ${r.ease_factor})`
  }).join('\n')
  const fallback = topics.length > SM2_TOPIC_LIMIT
    ? '\nDemais tópicos (sem cálculo SM-2): use os intervalos padrão +1d, +3d, +7d, +21d.'
    : ''
  return `\nREVISÃO ESPAÇADA SM-2 (substitui intervalos fixos — use estes):\n${lines}${fallback}`
}

// Pre-fetch 1 YouTube result for the primary topic.
// Returns null if YOUTUBE_API_KEY is absent or the lookup finds/fails: the plan is generated anyway.
async function fetchVideo(subjectName: string, mainTopic: string): Promise<YouTubeResult | null> {
  if (!process.env.YOUTUBE_API_KEY) return null
  const [video] = await searchYoutubeEducation({ query: `${subjectName} ${mainTopic}`, max_results: 1 })
  return video ?? null
}

const describeVideo = (video: YouTubeResult): string =>
  `"${toSingleLine(video.title, MAX_VIDEO_TITLE_CHARS)}" — ${video.url}`

const buildYoutubeContext = (video: YouTubeResult | null, mainTopic: string): string =>
  video
    ? `\nRECURSO SUGERIDO: Para o tópico "${mainTopic}", use no campo "tip" da primeira sessão: ${describeVideo(video)} (${toSingleLine(video.channel, 60)})`
    : ''

// A IA nem sempre copia a sugestão: o link é garantido aqui, no código.
const ensureVideoTip = (schedule: ScheduleWeek[], video: YouTubeResult | null): ScheduleWeek[] => {
  if (!video || JSON.stringify(schedule).includes(video.url)) return schedule
  const [firstWeek, ...otherWeeks] = schedule
  const [firstDay, ...otherDays] = firstWeek?.days ?? []
  if (!firstWeek || !firstDay) return schedule

  const suggestion = `Vídeo sugerido: ${describeVideo(video)}`
  const tip = firstDay.tip ? `${firstDay.tip} ${suggestion}` : suggestion
  return [{ ...firstWeek, days: [{ ...firstDay, tip }, ...otherDays] }, ...otherWeeks]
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
  const mainTopic   = topics[0] ?? subject.name
  const wantsVideo  = input.enableYoutube ?? input.learningFormats?.includes(VIDEO_FORMAT) ?? false
  const sm2Context  = buildSm2Context(topics)
  const video       = wantsVideo ? await fetchVideo(subject.name, mainTopic) : null
  const youtubeContext = buildYoutubeContext(video, mainTopic)

  const userPrompt = generatePlanPrompt({
    subjectName: subject.name, topics,
    hoursPerDay: input.hoursPerDay, daysPerWeek: input.daysPerWeek,
    totalWeeks, examDate: input.examDate, course: input.course ?? subject.course,
    priorKnowledgeLevel: input.priorKnowledgeLevel,
    learningFormats: input.learningFormats,
    previousBlocks: input.previousBlocks,
    applicationContext: input.applicationContext,
    studentLevel, urgency, concise,
  }) + sm2Context + youtubeContext

  const response = await generate(systemPrompt, userPrompt, maxTokens, { operation: 'plan:generate', userId: input.userId })

  // Checked before saving: a malformed plan is a 502 and the AI call is not refunded (it was billed).
  const parsedPlan = parseGeneratedPlan(response, { maxWeeks: totalWeeks, maxDaysPerWeek: input.daysPerWeek })
  const generatedPlan = { ...parsedPlan, schedule: ensureVideoTip(parsedPlan.schedule, video) }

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
