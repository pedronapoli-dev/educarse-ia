import type { CooldownResponse } from '@educarseia/types'
import { supabase } from './supabase'

export type SkillType = 'checkin' | 'recalibrate'

const COOLDOWN_HOURS: Record<SkillType, number> = {
  checkin:     24,
  recalibrate: 168, // 1 semana
}

const COOLDOWN_MESSAGES: Record<SkillType, string> = {
  checkin:     'Você já fez check-in recentemente. Tente novamente mais tarde.',
  recalibrate: 'Você já recalibrou o plano recentemente. Tente novamente na próxima semana.',
}

export interface SkillUsageClaim {
  allowed:   boolean
  cooldown?: CooldownResponse
  /** Reserva gravada no log. Ausente quando a verificação falhou aberta. */
  usageId?:  string
}

// Reserva o uso por (user_id, skill_type, plan_id); sem plan_id (Phase 1, dados
// manuais) o cooldown vale por usuário. A decisão e a gravação acontecem juntas no
// Postgres: verificar daqui e gravar depois da IA deixaria requisições simultâneas passarem.
export const claimSkillUsage = async (
  userId: string,
  planId: string | undefined,
  skillType: SkillType,
): Promise<SkillUsageClaim> => {
  const { data, error } = await supabase
    .rpc('claim_skill_usage', {
      p_user_id:        userId,
      p_plan_id:        planId ?? null,
      p_skill_type:     skillType,
      p_cooldown_hours: COOLDOWN_HOURS[skillType],
    })
    .maybeSingle<{ allowed: boolean; usage_id: string | null; retry_at: string | null }>()

  if (error || !data) {
    // fail open: não bloqueia por erro de DB
    console.error(`[cooldowns] claim_skill_usage falhou para ${skillType}:`, error?.message ?? 'sem resposta')
    return { allowed: true }
  }

  if (!data.allowed) {
    return {
      allowed:  false,
      cooldown: {
        cooldown: true,
        retry_at: new Date(data.retry_at as string).toISOString(),
        message:  COOLDOWN_MESSAGES[skillType],
      },
    }
  }

  return { allowed: true, usageId: data.usage_id ?? undefined }
}

// Devolve a reserva: a habilidade não chegou a ser entregue ao aluno.
export const releaseSkillUsage = async (userId: string, claim: SkillUsageClaim): Promise<void> => {
  if (!claim.usageId) return
  const { error } = await supabase
    .from('skill_usage_log')
    .delete()
    .eq('id', claim.usageId)
    .eq('user_id', userId)
  if (error) console.error('[cooldowns] falha ao liberar reserva:', error.message)
}

// Executa a habilidade mantendo a reserva só se ela terminar com sucesso.
export const runWithSkillUsage = async <T>(
  userId: string,
  claim: SkillUsageClaim,
  run: () => Promise<T>,
): Promise<T> => {
  try {
    return await run()
  } catch (error) {
    await releaseSkillUsage(userId, claim)
    throw error
  }
}
