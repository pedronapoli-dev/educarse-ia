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

/** Reserva gravada no log: devolvida com releaseSkillUsage se a habilidade não for entregue. */
export interface GrantedSkillUsage {
  allowed: true
  usageId: string
}

export type SkillUsageClaim =
  | GrantedSkillUsage
  | { allowed: false; cooldown: CooldownResponse }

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
    .maybeSingle<
      | { allowed: true;  usage_id: string; retry_at: null }
      | { allowed: false; usage_id: null;   retry_at: string }
    >()

  // Fail closed: sem a reserva gravada, nada impede a próxima requisição de passar também
  if (error) throw error
  if (!data) throw new Error(`claim_skill_usage não retornou resultado para ${skillType}`)

  if (!data.allowed) {
    return {
      allowed:  false,
      cooldown: {
        cooldown: true,
        retry_at: new Date(data.retry_at).toISOString(),
        message:  COOLDOWN_MESSAGES[skillType],
      },
    }
  }

  return { allowed: true, usageId: data.usage_id }
}

// Devolve a reserva: a habilidade não chegou a ser entregue ao aluno.
export const releaseSkillUsage = async (userId: string, claim: GrantedSkillUsage): Promise<void> => {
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
  claim: GrantedSkillUsage,
  run: () => Promise<T>,
): Promise<T> => {
  try {
    return await run()
  } catch (error) {
    await releaseSkillUsage(userId, claim)
    throw error
  }
}
