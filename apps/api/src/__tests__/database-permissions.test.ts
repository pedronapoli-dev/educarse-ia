/**
 * Ataques diretos ao PostgREST com a sessão de um usuário comum, sem passar pela API.
 *
 * Cobrança, limites e progresso só valem se a API (service_role) for a única a
 * escrever no banco. As asserções olham o estado final no banco, não o
 * código de erro: um UPDATE barrado por RLS retorna sucesso com zero linhas.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createTestUser, deleteTestUser, getAdmin, signInAsTestUser } from './helpers/fixtures'

describe('permissões do role authenticated', () => {
  const admin = getAdmin()
  let userId: string
  let attacker: SupabaseClient

  beforeEach(async () => {
    userId = await createTestUser()
    attacker = await signInAsTestUser(userId)
  })

  afterEach(async () => {
    if (userId) await deleteTestUser(userId)
  })

  const readProfile = async () => {
    const { data, error } = await admin.from('users').select('*').eq('id', userId).maybeSingle()
    if (error) throw new Error(`Falha ao ler perfil: ${error.message}`)
    return data
  }

  describe('users', () => {
    it('lê o próprio perfil (usado pelo dashboard e pela conta)', async () => {
      const { data, error } = await attacker.from('users').select('*').eq('id', userId).single()

      expect(error).toBeNull()
      expect(data).toMatchObject({ id: userId, plan: 'free' })
    })

    it.each([
      { column: 'plan', original: 'free', forged: 'max' },
      { column: 'api_calls_this_month', original: 7, forged: 0 },
      { column: 'plans_count', original: 1, forged: 0 },
      { column: 'stripe_customer_id', original: 'cus_original', forged: 'cus_de_outra_pessoa' },
    ])('não altera $column', async ({ column, original, forged }) => {
      const { error: seedError } = await admin
        .from('users').update({ [column]: original }).eq('id', userId)
      expect(seedError).toBeNull()

      await attacker.from('users').update({ [column]: forged }).eq('id', userId)

      expect(await readProfile()).toMatchObject({ [column]: original })
    })

    it('não apaga o próprio perfil', async () => {
      await attacker.from('users').delete().eq('id', userId)

      expect(await readProfile()).not.toBeNull()
    })

    it('não recria o perfil com um plano pago', async () => {
      const { error: seedError } = await admin.from('users').delete().eq('id', userId)
      expect(seedError).toBeNull()

      await attacker.from('users').insert({ id: userId, email: 'forjado@educarseia.test', plan: 'max' })

      expect(await readProfile()).toBeNull()
    })
  })

  describe('plans', () => {
    it('não cria plano sem passar pelo limite da API', async () => {
      const { data: subject, error: seedError } = await admin
        .from('subjects').insert({ user_id: userId, name: 'Cálculo I' }).select('id').single()
      if (seedError) throw new Error(`Falha ao criar ementa: ${seedError.message}`)

      await attacker.from('plans').insert({
        user_id: userId,
        subject_id: subject.id,
        title: 'Plano forjado',
        hours_per_day: 2,
        days_per_week: 5,
        total_weeks: 4,
      })

      const { count, error } = await admin
        .from('plans').select('id', { count: 'exact', head: true }).eq('user_id', userId)
      expect(error).toBeNull()
      expect(count).toBe(0)
    })
  })

  describe('tabelas de conteúdo e progresso', () => {
    type ContentTable = 'subjects' | 'exercises' | 'study_sessions' | 'skill_usage_log'

    const insertRow = async (table: string, values: Record<string, unknown>): Promise<string> => {
      const { data, error } = await admin.from(table).insert(values).select('id').single()
      if (error) throw new Error(`Falha ao criar linha em ${table}: ${error.message}`)
      return data.id as string
    }

    // Cria uma linha legítima em cada tabela e devolve os valores usados em cada uma
    const seedContent = async () => {
      const subject = { user_id: userId, name: 'Cálculo I' }
      const subjectId = await insertRow('subjects', subject)
      const planId = await insertRow('plans', {
        user_id: userId, subject_id: subjectId, title: 'Plano',
        hours_per_day: 2, days_per_week: 5, total_weeks: 4,
      })
      const values: Record<ContentTable, Record<string, unknown>> = {
        subjects: subject,
        exercises: {
          plan_id: planId, user_id: userId, topic: 'Limites', question: 'Quanto é 1 + 1?',
          options: [], answer: 'a', explanation: 'Soma.',
        },
        study_sessions: { plan_id: planId, user_id: userId, topic: 'Limites', week: 1, day: 1 },
        skill_usage_log: { plan_id: planId, user_id: userId, skill_type: 'checkin' },
      }
      await insertRow('exercises', values.exercises)
      await insertRow('study_sessions', values.study_sessions)
      await insertRow('skill_usage_log', values.skill_usage_log)
      return values
    }

    const readRows = async (table: ContentTable) => {
      const { data, error } = await admin.from(table).select('*').eq('user_id', userId)
      if (error) throw new Error(`Falha ao ler ${table}: ${error.message}`)
      return data
    }

    it.each<{ table: ContentTable; forged: Record<string, unknown> }>([
      { table: 'subjects', forged: { name: 'Forjado' } },
      { table: 'exercises', forged: { answer: 'd' } },
      { table: 'study_sessions', forged: { completed: true } },
      { table: 'skill_usage_log', forged: { created_at: '2020-01-01T00:00:00Z' } },
    ])('não cria, altera nem apaga linhas em $table', async ({ table, forged }) => {
      const values = await seedContent()
      const original = await readRows(table)
      expect(original).toHaveLength(1)

      await attacker.from(table).insert(values[table])
      expect(await readRows(table)).toEqual(original)

      await attacker.from(table).update(forged).eq('user_id', userId)
      expect(await readRows(table)).toEqual(original)

      await attacker.from(table).delete().eq('user_id', userId)
      expect(await readRows(table)).toEqual(original)
    })
  })

  describe('exercises', () => {
    const seedExercise = async () => {
      const { data: subject, error: subjectError } = await admin
        .from('subjects').insert({ user_id: userId, name: 'Cálculo I' }).select('id').single()
      if (subjectError) throw new Error(`Falha ao criar ementa: ${subjectError.message}`)
      const { data: plan, error: planError } = await admin.from('plans').insert({
        user_id: userId, subject_id: subject.id, title: 'Plano', hours_per_day: 2, days_per_week: 5, total_weeks: 4,
      }).select('id').single()
      if (planError) throw new Error(`Falha ao criar plano: ${planError.message}`)
      const { error } = await admin.from('exercises').insert({
        plan_id: plan.id, user_id: userId, topic: 'Limites', question: 'Quanto é 1 + 1?',
        options: [], answer: 'a', explanation: 'Soma.',
      })
      if (error) throw new Error(`Falha ao criar exercício: ${error.message}`)
    }

    it('lê o enunciado dos próprios exercícios', async () => {
      await seedExercise()

      const { data, error } = await attacker.from('exercises').select('question, user_answer').eq('user_id', userId)

      expect(error).toBeNull()
      expect(data).toEqual([{ question: 'Quanto é 1 + 1?', user_answer: null }])
    })

    it.each(['answer', 'explanation', '*'])('não lê o gabarito pela coluna %s', async (columns) => {
      await seedExercise()

      const { data, error } = await attacker.from('exercises').select(columns).eq('user_id', userId)

      expect(error).not.toBeNull()
      expect(data).toBeNull()
    })
  })

  describe('increment_api_calls', () => {
    it('não incrementa o contador de outro usuário', async () => {
      const victimId = await createTestUser()
      try {
        await attacker.rpc('increment_api_calls', { user_id: victimId })

        const { data, error } = await admin
          .from('users').select('api_calls_this_month').eq('id', victimId).single()
        expect(error).toBeNull()
        expect(data).toEqual({ api_calls_this_month: 0 })
      } finally {
        await deleteTestUser(victimId)
      }
    })
  })

  describe('funções de limite da API', () => {
    it('não cria plano sem limite chamando create_plan_within_limit', async () => {
      const { data: subject, error: subjectError } = await admin
        .from('subjects').insert({ user_id: userId, name: 'Cálculo I' }).select('id').single()
      expect(subjectError).toBeNull()

      const { error } = await attacker.rpc('create_plan_within_limit', {
        p_user_id: userId, p_limit: null, p_subject_id: subject!.id, p_title: 'Forjado',
        p_hours_per_day: 2, p_days_per_week: 5, p_exam_date: null, p_total_weeks: 1,
        p_schedule: [], p_application_context: null,
      })

      expect(error).not.toBeNull()
      const { count } = await admin.from('plans').select('id', { count: 'exact', head: true }).eq('user_id', userId)
      expect(count).toBe(0)
    })

    it('não reserva uso de habilidade chamando claim_skill_usage', async () => {
      const { error } = await attacker.rpc('claim_skill_usage', {
        p_user_id: userId, p_plan_id: null, p_skill_type: 'checkin', p_cooldown_hours: 24,
      })

      expect(error).not.toBeNull()
      const { count } = await admin.from('skill_usage_log').select('id', { count: 'exact', head: true }).eq('user_id', userId)
      expect(count).toBe(0)
    })
  })
})
