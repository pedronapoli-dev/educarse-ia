import { createClient } from './supabase'
import type { Plan, Subject, ParsedSubject, EmentarioEntry, Exercise, CreatePlanInput, PlanCheckin, RecalibrateResult, LimitedResponse, CooldownResponse } from '@/types'

export type SubjectParseResult =
  | { subject: Subject; isEmentario?: never }
  | { isEmentario: true; entries: EmentarioEntry[]; selection_limit: number; subject?: never }

const BASE_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001'

export class ApiLimitError extends Error {
  readonly limited = true
  readonly upgrade_url: string
  readonly usage: LimitedResponse['usage']
  constructor(data: LimitedResponse) {
    super('Limite do plano atingido.')
    this.upgrade_url = data.upgrade_url
    this.usage       = data.usage
  }
}

export class ApiCooldownError extends Error {
  readonly cooldown = true
  readonly retry_at: string
  constructor(data: CooldownResponse) {
    super(data.message)
    this.retry_at = data.retry_at
  }
}

async function getAuthHeader(): Promise<Record<string, string>> {
  const supabase = createClient()
  const { data } = await supabase.auth.getSession()
  const token = data.session?.access_token
  return token ? { Authorization: `Bearer ${token}` } : {}
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const authHeader = await getAuthHeader()
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...authHeader },
    body: body ? JSON.stringify(body) : undefined,
  })
  if (!res.ok) {
    const data = await res.json().catch(() => ({}))
    if (res.status === 402) throw new ApiLimitError(data as LimitedResponse)
    if (res.status === 429 && (data as Partial<CooldownResponse>).cooldown) throw new ApiCooldownError(data as CooldownResponse)
    throw { status: res.status, error: res.statusText, ...data }
  }
  if (res.status === 204) return undefined as T
  return res.json()
}

export const api = {
  post: <T>(path: string, body: unknown) => request<T>('POST', path, body),
}

export const subjectsApi = {
  uploadPdf: async (file: File): Promise<SubjectParseResult> => {
    const authHeader = await getAuthHeader()
    const form = new FormData()
    form.append('file', file)
    const res = await fetch(`${BASE_URL}/api/subjects/upload`, { method: 'POST', headers: authHeader, body: form })
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: res.statusText }))
      if (res.status === 402) throw new ApiLimitError(err as LimitedResponse)
      throw { status: res.status, ...err }
    }
    return res.json() as Promise<SubjectParseResult>
  },
  fromText: (text: string)  => request<SubjectParseResult>('POST', '/api/subjects/text', { text }),
  completeEmentario: (entries: EmentarioEntry[]) =>
    request<{ subjects: ParsedSubject[] }>('POST', '/api/subjects/ementario/complete', {
      entries: entries.map(entry => ({ source_text: entry.source_text })),
    }),
  batch:    (subjects: ParsedSubject[]) => request<{ subjects: Subject[] }>('POST', '/api/subjects/batch', { subjects }),
  list:     ()              => request<{ subjects: Subject[] }>('GET', '/api/subjects'),
  get:      (id: string)    => request<{ subject: Subject }>('GET', `/api/subjects/${id}`),
  patch:    (id: string, body: Partial<Pick<Subject, 'name' | 'code' | 'course' | 'university' | 'credits'>>) =>
    request<{ subject: Subject }>('PATCH', `/api/subjects/${id}`, body),
  delete:   (id: string)    => request<void>('DELETE', `/api/subjects/${id}`),
}

export const plansApi = {
  generate: (body: CreatePlanInput) => request<{ plan: Plan }>('POST', '/api/plans', body),
  list:     ()                      => request<{ plans: Plan[] }>('GET', '/api/plans'),
  get:      (id: string)            => request<{ plan: Plan }>('GET', `/api/plans/${id}`),
  delete:   (id: string)            => request<void>('DELETE', `/api/plans/${id}`),
  completeSession: (planId: string, week: number, day: number, durationActual?: number) =>
    request<{ ok: boolean }>('PATCH', `/api/plans/${planId}/session`, { week, day, duration_actual: durationActual }),
}

export const skillsApi = {
  checkin: (body: {
    plan_id?: string
    week: number
    topics_covered: string[]
    mastery_criteria_results: { topic: string; achieved: boolean; notes?: string }[]
    spaced_reviews_done: boolean
    difficulties: string
    hours_studied_this_week: number
    hours_planned_this_week: number
    application_context: string
  }) => request<{ checkin: PlanCheckin }>('POST', '/api/skills/checkin', body),

  recalibrate: (body: {
    plan_id?: string
    blocked_topic: string
    block_type: 'compreensão' | 'ritmo-baixo' | 'ritmo-alto' | 'motivação'
    weeks_current: number
    weeks_remaining: number
    topics_remaining: string[]
    topics_done: string[]
    application_context: string
    current_scaffolding: string
  }) => request<{ recalibration: RecalibrateResult }>('POST', '/api/skills/recalibrate', body),
}

export const accountApi = {
  delete: () => request<void>('DELETE', '/api/account'),
}

export const exercisesApi = {
  generate: (body: { plan_id: string; topic: string; subject_name: string; course?: string; count?: number; bloom_level?: string; plan_phase?: string }) =>
    request<{ exercises: Exercise[] }>('POST', '/api/exercises/generate', body),
  listByPlan: (planId: string) => request<{ exercises: Exercise[] }>('GET', `/api/exercises?plan_id=${planId}`),
  answer: (exerciseId: string, answer: string) =>
    request<{ correct: boolean; answer: string; explanation: string }>('PATCH', `/api/exercises/${exerciseId}/answer`, { answer }),
}
