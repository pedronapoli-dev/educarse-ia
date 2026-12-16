/**
 * O trigger handle_new_user cria o perfil em public.users a cada cadastro.
 * Ele roda como SECURITY DEFINER com search_path fixo: este teste garante que
 * o cadastro continua criando o perfil completo depois dessa restrição.
 */

import { randomUUID } from 'crypto'
import { describe, it, expect, afterEach } from 'vitest'
import { deleteTestUser, getAdmin } from './helpers/fixtures'

describe('cadastro cria o perfil', () => {
  const admin = getAdmin()
  let userId: string | undefined

  afterEach(async () => {
    if (userId) await deleteTestUser(userId)
    userId = undefined
  })

  it('grava email, nome e plano free em public.users', async () => {
    const email = `signup-${randomUUID()}@educarseia.test`
    const { data, error } = await admin.auth.admin.createUser({
      email,
      password: 'test-password-123',
      email_confirm: true,
      user_metadata: { full_name: 'Ana Souza' },
    })
    if (error) throw new Error(`Falha ao cadastrar: ${error.message}`)
    userId = data.user.id

    const { data: profile, error: readError } = await admin
      .from('users').select('id, email, full_name, plan').eq('id', userId).single()

    expect(readError).toBeNull()
    expect(profile).toEqual({ id: userId, email, full_name: 'Ana Souza', plan: 'free' })
  })
})
