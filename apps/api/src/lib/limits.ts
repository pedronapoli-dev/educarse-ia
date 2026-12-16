import { MAX_EMENTARIO_SELECTION, PLAN_LIMITS } from '@educarseia/types'
import type { UserPlan, LimitedResponse, UsageWarning } from '@educarseia/types'
import { runWithAiBilling } from './ai-billing'
import { PublicError } from './public-error'
import { supabase } from './supabase'

// ── Constantes ────────────────────────────────────────────────────────────────

const WARNING_THRESHOLD = 0.8  // Avisa quando uso >= 80%

// ── Helpers internos ──────────────────────────────────────────────────────────

const buildUsage = (used: number, max: number | null) => ({
  used,
  max,
  percent: max === null ? 0 : Math.round((used / max) * 100),
})

// ── Conta do aluno ────────────────────────────────────────────────────────────

// O JWT continua válido por até 1h depois de excluir a conta, mas a linha em
// public.users já não existe: sem ela não há plano nem cota, então a requisição é recusada.
export class AccountNotFoundError extends PublicError {
  constructor() {
    super(401, 'Conta não encontrada. Entre novamente.')
    this.name = 'AccountNotFoundError'
  }
}

export const getUserPlan = async (userId: string): Promise<UserPlan> => {
  const { data, error } = await supabase
    .from('users')
    .select('plan')
    .eq('id', userId)
    .maybeSingle<{ plan: UserPlan }>()
  if (error) throw error
  if (!data) throw new AccountNotFoundError()
  return data.plan
}

// ── Verificação de limite de planos ──────────────────────────────────────────

export interface PlansLimitResult {
  allowed: boolean
  limited?: LimitedResponse
}

export const checkPlansLimit = async (
  userId: string,
  plan: UserPlan,
  plansCount: number,
): Promise<PlansLimitResult> => {
  const { maxPlans } = PLAN_LIMITS[plan]
  if (maxPlans === null) return { allowed: true }

  if (plansCount >= maxPlans) {
    return { allowed: false, limited: buildPlansLimited(plansCount, maxPlans) }
  }
  return { allowed: true }
}

export const buildPlansLimited = (plansCount: number, maxPlans: number): LimitedResponse => ({
  limited:     true,
  upgrade_url: '/planos',
  usage:       buildUsage(plansCount, maxPlans),
})

// O limite foi atingido entre a verificação inicial e a gravação do plano
// (outra requisição do mesmo aluno criou o plano que faltava).
export class PlanLimitReachedError extends Error {
  constructor(readonly maxPlans: number) {
    super('Limite de planos atingido.')
    this.name = 'PlanLimitReachedError'
  }
}

/** Quantas disciplinas de um ementário o aluno pode escolher, dado o saldo de planos. */
export const getEmentarioSelectionLimit = (plan: UserPlan, plansCount: number): number => {
  const { maxPlans } = PLAN_LIMITS[plan]
  if (maxPlans === null) return MAX_EMENTARIO_SELECTION
  return Math.min(MAX_EMENTARIO_SELECTION, Math.max(0, maxPlans - plansCount))
}

// ── Contagem de planos ────────────────────────────────────────────────────────

// Fonte da verdade: os planos que o aluno tem agora. Excluir um plano libera a vaga.
export const countUserPlans = async (userId: string): Promise<number> => {
  const { count, error } = await supabase
    .from('plans')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)
  if (error) throw error
  return count ?? 0
}

// ── Estorno de API calls ──────────────────────────────────────────────────────

export const refundApiCall = async (userId: string, amount = 1): Promise<void> => {
  const { error } = await supabase.rpc('refund_api_calls', { p_user_id: userId, p_amount: amount })
  if (error) console.error('[limits] refund_api_calls falhou:', error.message)
}

// Executa uma geração já contabilizada e devolve as chamadas que a IA não chegou a
// responder. Falhas depois da resposta não estornam: o custo já existiu, e um erro
// que o aluno consegue provocar viraria geração grátis.
export const runWithApiCallRefund = async <T>(
  userId: string,
  run: () => Promise<T>,
  chargedCalls = 1,
): Promise<T> => {
  const billing = { billedResponses: 0 }
  try {
    return await runWithAiBilling(billing, run)
  } finally {
    const unusedCalls = chargedCalls - billing.billedResponses
    if (unusedCalls > 0) await refundApiCall(userId, unusedCalls)
  }
}

// ── Verificação e incremento de API calls ────────────────────────────────────

export interface ApiCallResult {
  allowed:  boolean
  warning?: UsageWarning
  limited?: LimitedResponse
}

// Cobra `amount` chamadas de uma vez (tudo ou nada). A decisão acontece dentro do
// Postgres, com a linha travada: ler e gravar daqui deixaria requisições simultâneas passarem.
export const checkAndIncrementApiCall = async (
  userId: string,
  plan: UserPlan,
  amount = 1,
): Promise<ApiCallResult> => {
  const { maxApiCallsPerMonth } = PLAN_LIMITS[plan]

  const { data, error } = await supabase
    .rpc('consume_api_calls', { p_user_id: userId, p_amount: amount, p_limit: maxApiCallsPerMonth })
    .maybeSingle<{ allowed: boolean; used: number }>()

  // Fail closed: liberar a IA quando a cota não pode ser cobrada é gasto sem limite
  if (error) throw error
  if (!data) throw new AccountNotFoundError()

  if (maxApiCallsPerMonth === null) return { allowed: true }

  const usage = buildUsage(data.used, maxApiCallsPerMonth)

  if (!data.allowed) {
    return { allowed: false, limited: { limited: true, upgrade_url: '/planos', usage } }
  }

  if (usage.percent >= WARNING_THRESHOLD * 100) {
    return { allowed: true, warning: { warning: true, usage } }
  }

  return { allowed: true }
}
