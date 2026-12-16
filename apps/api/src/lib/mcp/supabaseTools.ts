// Supabase Progress MCP Tools
// Provides Claude with real student data from the DB,
// replacing manually self-reported fields in checkin/recalibrate prompts.

import type Anthropic from '@anthropic-ai/sdk'
import { supabase } from '../supabase'

// ── Local schedule interfaces ─────────────────────────────────────────────────

interface ScheduleDay {
  day?:       number
  topic:      string
  type?:      string
  completed?: boolean
  review_of?: string[]
}

interface ScheduleWeekRaw {
  week:               number
  days?:              ScheduleDay[]
  scaffolding_level?: string
}

// ── Tool definitions (passed to Anthropic API) ────────────────────────────────

export const SUPABASE_TOOLS: Anthropic.Tool[] = [
  {
    name: 'get_student_progress',
    description: 'Returns real study session data for a specific week of a plan. Replaces self-reported hours and topics in the check-in.',
    input_schema: {
      type: 'object' as const,
      required: ['week_number'],
      properties: {
        week_number: { type: 'integer', description: 'Week number to retrieve data for' },
      },
    },
  },
  {
    name: 'get_spaced_review_status',
    description: 'Returns whether spaced reviews (Ebbinghaus) were completed since a given date. Identifies missed reviews.',
    input_schema: {
      type: 'object' as const,
      properties: {
        since_date: { type: 'string', description: 'ISO date string. Defaults to 7 days ago if omitted.' },
      },
    },
  },
  {
    name: 'get_plan_context',
    description: 'Returns current state of the study plan (weeks, topics done/remaining, scaffolding). Used by recalibrate.',
    input_schema: {
      type: 'object' as const,
      properties: {},
    },
  },
]

// Pre-filtered tool subsets for specific skills
export const CHECKIN_TOOLS = SUPABASE_TOOLS.filter(t =>
  ['get_student_progress', 'get_spaced_review_status'].includes(t.name)
)

export const RECALIBRATE_TOOLS = SUPABASE_TOOLS.filter(t =>
  t.name === 'get_plan_context'
)

// ── Tool executors ────────────────────────────────────────────────────────────

// A failed query must not reach the model as "no progress": the thrown error
// becomes a tool_result with is_error in generateWithTools.
const throwOnQueryError = (toolName: string, table: string, error: { message: string } | null): void => {
  if (error) throw new Error(`${toolName}: falha ao consultar ${table}: ${error.message}`)
}

// Bound server-side from the authenticated request; never accepted from the model.
export interface PlanToolScope {
  userId: string
  planId: string
}

export interface StudentProgressResult {
  sessions_completed:           number
  sessions_planned:             number
  actual_hours:                 number
  exercise_accuracy_by_topic:   { topic: string; correct: number; total: number }[]
}

export const getStudentProgress = async (scope: PlanToolScope, input: { week_number: number }): Promise<StudentProgressResult> => {
  const [sessionsRes, exercisesRes, planRes] = await Promise.all([
    supabase.from('study_sessions')
      .select('week, day, duration_actual, completed')
      .eq('plan_id', scope.planId)
      .eq('user_id', scope.userId)
      .eq('week', input.week_number),
    supabase.from('exercises')
      .select('topic, answer, user_answer, answered_at')
      .eq('plan_id', scope.planId)
      .eq('user_id', scope.userId)
      .not('answered_at', 'is', null),
    supabase.from('plans')
      .select('schedule')
      .eq('id', scope.planId)
      .eq('user_id', scope.userId)
      .single(),
  ])

  throwOnQueryError('get_student_progress', 'study_sessions', sessionsRes.error)
  throwOnQueryError('get_student_progress', 'exercises', exercisesRes.error)
  throwOnQueryError('get_student_progress', 'plans', planRes.error)

  const sessions   = sessionsRes.data ?? []
  const exercises  = exercisesRes.data ?? []
  const schedule   = (planRes.data?.schedule as ScheduleWeekRaw[]) ?? []

  // Count planned sessions for this week from plan schedule
  const weekSchedule    = schedule.find((w: ScheduleWeekRaw) => w.week === input.week_number)
  const sessionsPlanned = weekSchedule?.days?.length ?? 0

  const sessionsCompleted = sessions.filter(s => s.completed).length
  const actualHours       = sessions.reduce((sum, s) => sum + ((s.duration_actual ?? 0) / 60), 0)

  // Aggregate exercise accuracy by topic
  const topicMap = new Map<string, { correct: number; total: number }>()
  for (const ex of exercises) {
    const entry = topicMap.get(ex.topic) ?? { correct: 0, total: 0 }
    entry.total++
    if (ex.user_answer === ex.answer) entry.correct++
    topicMap.set(ex.topic, entry)
  }

  return {
    sessions_completed:         sessionsCompleted,
    sessions_planned:           sessionsPlanned,
    actual_hours:               Math.round(actualHours * 10) / 10,
    exercise_accuracy_by_topic: Array.from(topicMap.entries()).map(([topic, v]) => ({ topic, ...v })),
  }
}

export interface SpacedReviewStatusResult {
  reviews_due:       number
  reviews_completed: number
  missed_topics:     string[]
}

// A schedule day is identified by (week, day), unique per plan since the
// study_sessions_plan_week_day_key constraint; topics repeat across days.
const dayKey = (week: number, day: number): string => `${week}:${day}`

const isAtOrBefore = (week: number, day: number, limit: { week: number; day: number }): boolean =>
  week < limit.week || (week === limit.week && day <= limit.day)

// Reviews are matched to completed sessions by (week, day), never by topic:
// a theory session on the reviewed topic is not the review.
// Due = review days the student has already reached (at or before the furthest
// completed day); later ones are still upcoming, not missed.
export const getSpacedReviewStatus = async (scope: PlanToolScope, input: { since_date?: string }): Promise<SpacedReviewStatusResult> => {
  const since = input.since_date ?? new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString()

  const [planRes, sessionsRes] = await Promise.all([
    supabase.from('plans').select('schedule')
      .eq('id', scope.planId).eq('user_id', scope.userId).single(),
    supabase.from('study_sessions')
      .select('week, day, completed_at')
      .eq('plan_id', scope.planId)
      .eq('user_id', scope.userId)
      .eq('completed', true),
  ])
  throwOnQueryError('get_spaced_review_status', 'plans', planRes.error)
  throwOnQueryError('get_spaced_review_status', 'study_sessions', sessionsRes.error)

  const schedule          = (planRes.data?.schedule as ScheduleWeekRaw[]) ?? []
  const completedSessions = sessionsRes.data ?? []
  const sinceTime         = new Date(since).getTime()

  const completedAtByDay = new Map<string, string | null>(
    completedSessions.map(session => [dayKey(session.week, session.day), session.completed_at]),
  )
  const furthestCompleted = completedSessions.reduce<{ week: number; day: number } | null>(
    (furthest, session) =>
      furthest && isAtOrBefore(session.week, session.day, furthest) ? furthest : { week: session.week, day: session.day },
    null,
  )

  const dueReviewDays = schedule.flatMap((scheduleWeek: ScheduleWeekRaw) =>
    (scheduleWeek.days ?? []).flatMap((scheduleDay: ScheduleDay) => {
      const { day } = scheduleDay
      if (scheduleDay.type !== 'revisao' || typeof day !== 'number') return []
      if (furthestCompleted === null || !isAtOrBefore(scheduleWeek.week, day, furthestCompleted)) return []
      const key = dayKey(scheduleWeek.week, day)
      return [{
        topic:       scheduleDay.topic,
        isCompleted: completedAtByDay.has(key),
        completedAt: completedAtByDay.get(key) ?? null,
      }]
    }),
  )

  const reviewsCompletedInWindow = dueReviewDays.filter(reviewDay =>
    reviewDay.completedAt !== null && new Date(reviewDay.completedAt).getTime() >= sinceTime)
  const missedTopics = dueReviewDays
    .filter(reviewDay => !reviewDay.isCompleted)
    .map(reviewDay => reviewDay.topic)

  return {
    reviews_due:       dueReviewDays.length,
    reviews_completed: reviewsCompletedInWindow.length,
    missed_topics:     missedTopics.slice(0, 10), // cap to avoid huge payloads
  }
}

export interface PlanContextResult {
  current_week:            number
  total_weeks:             number
  exam_date:               string | null
  topics_done:             string[]
  topics_remaining:        string[]
  current_scaffolding_level: string
  progress_percent:        number
}

export const getPlanContext = async (scope: PlanToolScope): Promise<PlanContextResult> => {
  const { data: plan, error: planError } = await supabase.from('plans')
    .select('schedule, total_weeks, exam_date, progress')
    .eq('id', scope.planId).eq('user_id', scope.userId).single()
  throwOnQueryError('get_plan_context', 'plans', planError)

  if (!plan) throw new Error(`Plan not found: ${scope.planId}`)

  const schedule    = (plan.schedule as ScheduleWeekRaw[]) ?? []
  const allDays     = schedule.flatMap((w: ScheduleWeekRaw) => w.days ?? [])
  const doneDays    = allDays.filter((d: ScheduleDay) => d.completed)
  const notDoneDays = allDays.filter((d: ScheduleDay) => !d.completed)

  // Current week = last week with any completed session, or 1
  const completedWeeks = schedule.filter((w: ScheduleWeekRaw) => w.days?.some((d: ScheduleDay) => d.completed))
  const currentWeek    = completedWeeks.length > 0 ? completedWeeks[completedWeeks.length - 1].week : 1

  // Scaffolding level from current week
  const currentWeekObj      = schedule.find((w: ScheduleWeekRaw) => w.week === currentWeek)
  const currentScaffolding  = currentWeekObj?.scaffolding_level ?? 'medio'

  return {
    current_week:              currentWeek,
    total_weeks:               plan.total_weeks,
    exam_date:                 plan.exam_date ?? null,
    topics_done:               [...new Set(doneDays.map((d: ScheduleDay) => d.topic))],
    topics_remaining:          [...new Set(notDoneDays.map((d: ScheduleDay) => d.topic))],
    current_scaffolding_level: currentScaffolding,
    progress_percent:          plan.progress ?? 0,
  }
}

// ── Executor dispatcher ───────────────────────────────────────────────────────

export const executeSupabaseTool = async (scope: PlanToolScope, name: string, input: unknown): Promise<unknown> => {
  switch (name) {
    case 'get_student_progress':    return getStudentProgress(scope, input as { week_number: number })
    case 'get_spaced_review_status': return getSpacedReviewStatus(scope, input as { since_date?: string })
    case 'get_plan_context':        return getPlanContext(scope)
    default: throw new Error(`Unknown supabase tool: ${name}`)
  }
}
