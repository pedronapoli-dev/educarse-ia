import { randomUUID } from 'crypto'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

const TEST_PASSWORD = 'test-password-123'

export function getAdmin() {
  return createClient(
    process.env.SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } }
  )
}

export async function createTestUser(): Promise<string> {
  const admin = getAdmin()
  const { data, error } = await admin.auth.admin.createUser({
    email: `test-${randomUUID()}@educarseia.test`,
    password: TEST_PASSWORD,
    email_confirm: true,
  })
  if (error) throw new Error(`Falha ao criar usuário de teste: ${error.message}`)
  return data.user.id
}

export async function deleteTestUser(userId: string): Promise<void> {
  const admin = getAdmin()
  await admin.auth.admin.deleteUser(userId)
}

/**
 * Cliente com a sessão real do usuário (role `authenticated`), como no navegador.
 * Sujeito a grants e RLS, ao contrário de getAdmin().
 */
export async function signInAsTestUser(userId: string): Promise<SupabaseClient> {
  const { data, error: lookupError } = await getAdmin().auth.admin.getUserById(userId)
  if (lookupError || !data.user.email) {
    throw new Error(`Falha ao buscar usuário de teste: ${lookupError?.message ?? 'sem email'}`)
  }

  const client = createClient(
    process.env.SUPABASE_URL!,
    process.env.SUPABASE_ANON_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } }
  )
  const { error } = await client.auth.signInWithPassword({
    email: data.user.email,
    password: TEST_PASSWORD,
  })
  if (error) throw new Error(`Falha ao autenticar usuário de teste: ${error.message}`)
  return client
}
