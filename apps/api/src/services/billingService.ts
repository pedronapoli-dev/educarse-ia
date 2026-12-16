import type Stripe from 'stripe'
import type { UserPlan } from '@educarseia/types'
import { isMissingResource, stripe } from '../lib/stripe'
import { supabase } from '../lib/supabase'

// Estados finais: a assinatura não cobra mais nem pode voltar
const ENDED_STATUSES: Stripe.Subscription.Status[] = ['canceled', 'incomplete_expired']

// past_due mantém o acesso enquanto a Stripe ainda tenta cobrar o cartão
const ACCESS_STATUSES: Stripe.Subscription.Status[] = ['active', 'trialing', 'past_due']

const PLANS_BY_RANK: UserPlan[] = ['free', 'basic', 'beta', 'pro', 'max']

// Pagamento pausado (o portal permite) não muda o status: a assinatura segue `active` sem cobrar
const grantsAccess = ({ status, pause_collection }: Stripe.Subscription): boolean =>
  ACCESS_STATUSES.includes(status) && !pause_collection

/** O aluno já assina, mas a página para gerenciar a assinatura não abriu. */
export class BillingPortalError extends Error {}

// Mapeia Price ID → tier do plano
const resolvePlan = (priceId: string | undefined): UserPlan => {
  const plansByPrice: Record<string, UserPlan> = {
    [process.env.STRIPE_PRICE_ID_BASIC ?? '']: 'basic',
    [process.env.STRIPE_PRICE_ID_PRO   ?? '']: 'pro',
    [process.env.STRIPE_PRICE_ID_MAX   ?? '']: 'max',
    [process.env.STRIPE_PRICE_ID_BETA  ?? '']: 'beta',
  }
  return plansByPrice[priceId ?? ''] ?? 'pro'  // fallback conservador
}

// Um cliente apagado na Stripe não tem mais nada a cobrar
const emptyIfCustomerMissing = async <T>(list: Promise<{ data: T[] }>): Promise<T[]> => {
  try {
    return (await list).data
  } catch (err) {
    if (isMissingResource(err)) return []
    throw err
  }
}

const listOpenSubscriptions = async (customerId: string): Promise<Stripe.Subscription[]> => {
  const subscriptions = await emptyIfCustomerMissing(
    stripe.subscriptions.list({ customer: customerId, limit: 100 }),
  )
  return subscriptions.filter(subscription => !ENDED_STATUSES.includes(subscription.status))
}

const listOpenCheckouts = (customerId: string): Promise<Stripe.Checkout.Session[]> =>
  emptyIfCustomerMissing(stripe.checkout.sessions.list({ customer: customerId, status: 'open', limit: 100 }))

const expireCheckout = async (sessionId: string): Promise<void> => {
  try {
    await stripe.checkout.sessions.expire(sessionId)
  } catch (err) {
    // Entre listar e expirar, ela pode ter sido paga ou expirada por outra requisição
    const { status } = await stripe.checkout.sessions.retrieve(sessionId)
    if (status === 'open') throw err
  }
}

const expireCheckouts = async (sessions: Stripe.Checkout.Session[]): Promise<void> => {
  await Promise.all(sessions.map(session => expireCheckout(session.id)))
}

const customerExists = async (customerId: string): Promise<boolean> => {
  try {
    return !(await stripe.customers.retrieve(customerId)).deleted
  } catch (err) {
    if (isMissingResource(err)) return false
    throw err
  }
}

// Um único cliente por aluno: é o que permite enxergar todas as assinaturas dele
const ensureCustomer = async (userId: string): Promise<string> => {
  const { data: user, error } = await supabase
    .from('users').select('email, stripe_customer_id').eq('id', userId).single()
  if (error) throw new Error(`Falha ao buscar usuário ${userId}: ${error.message}`)

  const storedId = user.stripe_customer_id as string | null
  if (storedId && await customerExists(storedId)) return storedId

  // A chave de idempotência faz requisições simultâneas receberem o mesmo cliente
  const customer = await stripe.customers.create(
    { email: user.email as string, metadata: { user_id: userId } },
    { idempotencyKey: `customer:${userId}:${storedId ?? 'first'}` },
  )
  const { error: updateError } = await supabase
    .from('users').update({ stripe_customer_id: customer.id }).eq('id', userId)
  if (updateError) throw new Error(`Falha ao salvar cliente Stripe de ${userId}: ${updateError.message}`)

  return customer.id
}

const createPortalUrl = async (customerId: string, returnUrl: string): Promise<string> => {
  try {
    return (await stripe.billingPortal.sessions.create({ customer: customerId, return_url: returnUrl })).url
  } catch (err) {
    throw new BillingPortalError('Falha ao abrir o portal de assinatura', { cause: err })
  }
}

/**
 * URL para onde mandar quem quer assinar: o checkout ou, se já existe assinatura,
 * o portal onde ela é trocada ou cancelada. Nunca deixa duas páginas pagáveis.
 */
export const createSubscriptionUrl = async (
  userId: string, priceId: string, frontendUrl: string,
): Promise<string | null> => {
  const customerId = await ensureCustomer(userId)

  // Expirar antes de consultar: depois disto nenhuma página antiga pode virar assinatura
  await expireCheckouts(await listOpenCheckouts(customerId))
  if ((await listOpenSubscriptions(customerId)).length > 0) {
    return createPortalUrl(customerId, `${frontendUrl}/conta`)
  }

  const session = await stripe.checkout.sessions.create({
    mode:                 'subscription',
    customer:             customerId,
    allowed_payment_method_types: ['card'],
    line_items:  [{ price: priceId, quantity: 1 }],
    metadata:    { user_id: userId },
    success_url: `${frontendUrl}/planos/sucesso?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url:  `${frontendUrl}/planos`,
    locale:      'pt-BR',
  })

  // Requisições simultâneas escolhem a mesma vencedora, seja qual for a ordem em que cheguem aqui
  const [winner, ...losers] = (await listOpenCheckouts(customerId))
    .sort((first, second) => second.created - first.created || second.id.localeCompare(first.id))
  await expireCheckouts(losers)

  return (winner ?? session).url
}

/**
 * Grava o plano a partir das assinaturas que existem agora na Stripe, não do conteúdo
 * do evento: eventos repetidos ou fora de ordem chegam sempre ao mesmo resultado.
 * Com userId, também vincula o cliente ao aluno.
 */
export const syncPlan = async (
  customerId: string, userId?: string,
): Promise<{ userFound: boolean; openSubscriptions: number }> => {
  const subscriptions = await listOpenSubscriptions(customerId)
  const plan = subscriptions
    .filter(grantsAccess)
    .map(subscription => resolvePlan(subscription.items.data[0]?.price.id))
    .reduce<UserPlan>(
      (best, candidate) => PLANS_BY_RANK.indexOf(candidate) > PLANS_BY_RANK.indexOf(best) ? candidate : best,
      'free',
    )

  const users = supabase.from('users')
  const { data, error } = await (userId
    ? users.update({ plan, stripe_customer_id: customerId }).eq('id', userId)
    : users.update({ plan }).eq('stripe_customer_id', customerId)
  ).select('id')
  if (error) throw new Error(`Falha ao gravar o plano do cliente ${customerId}: ${error.message}`)

  return { userFound: data.length > 0, openSubscriptions: subscriptions.length }
}

/** Encerra tudo que ainda pode cobrar o cliente. Lança se algo continuar ativo. */
export const closeBilling = async (customerId: string): Promise<void> => {
  await expireCheckouts(await listOpenCheckouts(customerId))
  const subscriptions = await listOpenSubscriptions(customerId)
  await Promise.all(subscriptions.map(subscription => stripe.subscriptions.cancel(subscription.id)))
}
