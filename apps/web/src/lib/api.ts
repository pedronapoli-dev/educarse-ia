import { createClient } from './supabase'
import { getSafeRedirectPath } from './safe-redirect'
import type { Plan, Subject, EmentarioEntry, StudentExercise, ExerciseAnswerResult, CreatePlanInput, PlanCheckin, RecalibrateResult, LimitedResponse, CooldownResponse } from '@/types'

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

/** Falha da API, com a mensagem em pt-BR que ela mandou. */
export class ApiError extends Error {
  readonly status: number
  readonly code?: string
  readonly hint?: string
  constructor(status: number, data: Record<string, unknown>) {
    const message = [data.message, data.error].find((text): text is string => typeof text === 'string' && text.length > 0)
    super(message ?? 'Não foi possível concluir. Tente novamente.')
    this.status = status
    if (typeof data.code === 'string') this.code = data.code
    if (typeof data.hint === 'string') this.hint = data.hint
  }
}

/** A sessão acabou e não pôde ser renovada: o aluno já está a caminho do login. */
export class ApiAuthError extends Error {
  constructor() {
    super('Sua sessão expirou. Entre novamente.')
  }
}

const authHeaderFor = (accessToken: string | undefined): Record<string, string> =>
  accessToken ? { Authorization: `Bearer ${accessToken}` } : {}

const redirectToLogin = () => {
  const { origin, pathname, search } = window.location
  const next = getSafeRedirectPath(`${pathname}${search}`, origin, '/dashboard')
  // Carga completa de propósito: depois do signOut, nenhum estado da sessão antiga fica na memória.
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- api.ts roda fora de componentes, sem router
  window.location.assign(`/login?next=${encodeURIComponent(next)}`)
}

/**
 * Faz a chamada com o token atual. Num 401, renova a sessão e tenta uma vez de novo;
 * se ainda assim for recusada, encerra a sessão e leva o aluno ao login.
 */
const sendAuthorized = async (path: string, buildInit: (authHeader: Record<string, string>) => RequestInit): Promise<Response> => {
  const supabase = createClient()
  const { data } = await supabase.auth.getSession()
  const response = await fetch(`${BASE_URL}${path}`, buildInit(authHeaderFor(data.session?.access_token)))
  if (response.status !== 401) return response

  const { data: refreshed, error } = await supabase.auth.refreshSession()
  const retried = !error && refreshed.session
    ? await fetch(`${BASE_URL}${path}`, buildInit(authHeaderFor(refreshed.session.access_token)))
    : null
  if (retried && retried.status !== 401) return retried

  await supabase.auth.signOut()
  redirectToLogin()
  throw new ApiAuthError()
}

const throwApiError = async (response: Response): Promise<never> => {
  const data: Record<string, unknown> = await response.json().catch(() => ({}))
  if (response.status === 402) throw new ApiLimitError(data as unknown as LimitedResponse)
  if (response.status === 429 && data.cooldown) throw new ApiCooldownError(data as unknown as CooldownResponse)
  throw new ApiError(response.status, data)
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const response = await sendAuthorized(path, authHeader => ({
    method,
    // Fastify recusa com 400 um Content-Type JSON sem corpo (ex.: DELETE), então ele só vai com corpo
    headers: body ? { 'Content-Type': 'application/json', ...authHeader } : authHeader,
    body: body ? JSON.stringify(body) : undefined,
  }))
  if (!response.ok) return throwApiError(response)
  if (response.status === 204) return undefined as T
  return response.json()
}

export const api = {
  post: <T>(path: string, body: unknown) => request<T>('POST', path, body),
}

export const subjectsApi = {
  uploadPdf: async (file: File): Promise<SubjectParseResult> => {
    const form = new FormData()
    form.append('file', file)
    const response = await sendAuthorized('/api/subjects/upload', authHeader => ({ method: 'POST', headers: authHeader, body: form }))
    if (!response.ok) return throwApiError(response)
    return response.json() as Promise<SubjectParseResult>
  },
  fromText: (text: string)  => request<SubjectParseResult>('POST', '/api/subjects/text', { text }),
  completeEmentario: (entries: EmentarioEntry[], sourceType: 'pdf' | 'text') =>
    request<{ subjects: Subject[] }>('POST', '/api/subjects/ementario/complete', {
      source_type: sourceType,
      entries: entries.map(entry => ({ source_text: entry.source_text })),
    }),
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
    request<{ exercises: StudentExercise[] }>('POST', '/api/exercises/generate', body),
  listByPlan: (planId: string) => request<{ exercises: StudentExercise[] }>('GET', `/api/exercises?plan_id=${planId}`),
  answer: (exerciseId: string, answer: string) =>
    request<ExerciseAnswerResult>('PATCH', `/api/exercises/${exerciseId}/answer`, { answer }),
}
