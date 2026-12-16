/**
 * Cobrança e plano do aluno, com banco e rotas reais e uma Stripe em memória.
 *
 * As asserções olham o que o aluno pagaria (assinaturas vivas) e o plano que ele
 * tem no banco: os dois precisam concordar, mesmo com falhas e eventos fora de ordem.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { FastifyInstance } from 'fastify'
import rawBody from 'fastify-raw-body'
import Stripe from 'stripe'

vi.hoisted(() => {
  process.env.STRIPE_SECRET_KEY     = 'sk_test_123'
  process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test_secret'
  process.env.STRIPE_PRICE_ID_BASIC = 'price_basic'
  process.env.STRIPE_PRICE_ID_PRO   = 'price_pro'
  process.env.STRIPE_PRICE_ID_MAX   = 'price_max'
  process.env.STRIPE_PRICE_ID_BETA  = 'price_beta'
})

vi.mock('stripe', async (importOriginal) => (await import('./helpers/fake-stripe.js')).mockStripeModule(importOriginal))

import { accountRoutes } from '../routes/account'
import { checkoutRoutes } from '../routes/checkout'
import { webhookRoutes } from '../routes/webhook'
import { fakeStripe as fake } from './helpers/fake-stripe'
import { createTestUser, deleteTestUser, getAdmin } from './helpers/fixtures'
import { buildTestApp } from './helpers/setup'

type PaidPlan = 'basic' | 'pro' | 'max' | 'beta'

describe('cobrança e plano do aluno', () => {
  const admin = getAdmin()
  let app: FastifyInstance
  let userId: string

  beforeEach(async () => {
    fake.reset()
    userId = await createTestUser()
    app = await buildTestApp(userId, async (fastify) => {
      await fastify.register(rawBody, { field: 'rawBody', global: false, encoding: false, runFirst: true })
      await fastify.register(checkoutRoutes, { prefix: '/api' })
      await fastify.register(accountRoutes, { prefix: '/api' })
      await fastify.register(webhookRoutes, { prefix: '/api/webhooks' })
    })
  })

  afterEach(async () => {
    await app?.close()
    if (userId) await deleteTestUser(userId)
  })

  const readUser = async () => {
    const { data, error } = await admin
      .from('users').select('plan, stripe_customer_id').eq('id', userId).maybeSingle()
    if (error) throw new Error(`Falha ao ler usuário: ${error.message}`)
    return data as { plan: string; stripe_customer_id: string | null } | null
  }

  const seedUser = async (values: { plan?: PaidPlan; stripe_customer_id?: string }) => {
    const { error } = await admin.from('users').update(values).eq('id', userId)
    if (error) throw new Error(`Falha ao preparar usuário: ${error.message}`)
  }

  const subscribedUser = async (plan: PaidPlan, status: Stripe.Subscription.Status = 'active') => {
    const customer = fake.addCustomer()
    const subscription = fake.addSubscription(customer, `price_${plan}`, status)
    await seedUser({ plan, stripe_customer_id: customer })
    return { customer, subscription }
  }

  const checkout = (plan: PaidPlan) => app.inject({ method: 'POST', url: '/api/checkout', payload: { plan } })

  const deleteAccount = () => app.inject({ method: 'DELETE', url: '/api/account' })

  const sendEvent = (type: string, object: unknown) => {
    const payload = JSON.stringify({ id: 'evt_1', object: 'event', type, data: { object } })
    return app.inject({
      method: 'POST',
      url: '/api/webhooks/stripe',
      headers: {
        'content-type': 'application/json',
        'stripe-signature': Stripe.webhooks.generateTestHeaderString({ payload, secret: process.env.STRIPE_WEBHOOK_SECRET! }),
      },
      payload,
    })
  }

  describe('checkout', () => {
    it('assina e libera o plano do começo ao fim', async () => {
      const response = await checkout('basic')
      const session = fake.pay(response.json().url)
      await sendEvent('checkout.session.completed', session)

      expect(await readUser()).toEqual({ plan: 'basic', stripe_customer_id: session!.customer })
    })

    it('a página de checkout aceita só cartão', async () => {
      await checkout('basic')

      expect(fake.openSessions().map(session => session.allowedPaymentMethodTypes)).toEqual([['card']])
    })

    it('duas abas abertas não viram duas assinaturas', async () => {
      const firstTab = (await checkout('basic')).json().url
      const secondTab = (await checkout('pro')).json().url

      fake.pay(firstTab)
      fake.pay(secondTab)

      expect(fake.liveSubscriptions()).toHaveLength(1)
    })

    it('cliques simultâneos deixam no máximo uma página pagável', async () => {
      const responses = await Promise.all([checkout('basic'), checkout('pro'), checkout('max')])

      expect(responses.map(response => response.statusCode)).toEqual([200, 200, 200])
      for (const response of responses) fake.pay(response.json().url)
      expect(fake.liveSubscriptions()).toHaveLength(1)
    })

    it.each(['active', 'trialing', 'past_due', 'unpaid', 'paused'] as const)(
      'com assinatura %s, leva ao portal em vez de vender outra',
      async (status) => {
        const { customer } = await subscribedUser('basic', status)

        const response = await checkout('pro')

        expect(response.statusCode).toBe(200)
        expect(response.json().url).toBe(`https://billing.stripe.com/${customer}`)
        expect(fake.openSessions()).toHaveLength(0)
      },
    )

    it('se o portal falhar, avisa e não vende outra assinatura', async () => {
      await subscribedUser('basic')
      fake.failOn('billingPortal.sessions.create')

      const response = await checkout('pro')

      expect(response.statusCode).toBe(502)
      expect(response.json().error).toContain('já tem uma assinatura')
      expect(fake.openSessions()).toHaveLength(0)
    })

    it('quem cancelou pode assinar de novo com o mesmo cliente', async () => {
      const { customer, subscription } = await subscribedUser('basic')
      await fake.client.subscriptions.cancel(subscription.id)

      const session = fake.pay((await checkout('pro')).json().url)

      expect(session?.customer).toBe(customer)
    })

    it('recria o cliente que foi apagado na Stripe', async () => {
      const customer = fake.addCustomer()
      await seedUser({ stripe_customer_id: customer })
      fake.removeCustomer(customer)

      const response = await checkout('pro')

      expect(response.statusCode).toBe(200)
      expect(fake.pay(response.json().url)?.customer).toBe((await readUser())?.stripe_customer_id)
      expect((await readUser())?.stripe_customer_id).not.toBe(customer)
    })
  })

  describe('webhook', () => {
    it('cancelar uma de duas assinaturas mantém o plano da que continua paga', async () => {
      const { customer, subscription } = await subscribedUser('basic')
      fake.addSubscription(customer, 'price_pro')
      await fake.client.subscriptions.cancel(subscription.id)

      await sendEvent('customer.subscription.deleted', subscription)

      expect((await readUser())?.plan).toBe('pro')
    })

    it('evento atrasado não devolve o plano de uma assinatura cancelada', async () => {
      const { subscription } = await subscribedUser('pro')
      const staleSnapshot = structuredClone(subscription)
      await fake.client.subscriptions.cancel(subscription.id)

      await sendEvent('customer.subscription.deleted', subscription)
      await sendEvent('customer.subscription.updated', staleSnapshot)

      expect((await readUser())?.plan).toBe('free')
    })

    it.each([['past_due', 'pro'], ['unpaid', 'free']] as const)(
      'assinatura %s resulta no plano %s',
      async (status, expectedPlan) => {
        const { subscription } = await subscribedUser('pro', status)

        await sendEvent('customer.subscription.updated', subscription)

        expect((await readUser())?.plan).toBe(expectedPlan)
      },
    )

    it('preço que não é de nenhum plano não libera plano pago', async () => {
      const customer = fake.addCustomer()
      const subscription = fake.addSubscription(customer, 'price_legacy')
      await seedUser({ stripe_customer_id: customer })

      const response = await sendEvent('customer.subscription.updated', subscription)

      expect(response.statusCode).toBe(200)
      expect((await readUser())?.plan).toBe('free')
    })

    it('preço desconhecido mantém o plano que o aluno já tinha', async () => {
      const { customer, subscription } = await subscribedUser('basic')
      fake.addSubscription(customer, 'price_legacy')

      await sendEvent('customer.subscription.updated', subscription)

      expect((await readUser())?.plan).toBe('basic')
    })

    it('pausar o pagamento pelo portal suspende o plano, mesmo com a assinatura active', async () => {
      const { subscription } = await subscribedUser('pro')
      subscription.pause_collection = { behavior: 'void' }

      await sendEvent('customer.subscription.updated', subscription)

      expect((await readUser())?.plan).toBe('free')
    })

    it('rebaixa quem teve o cliente apagado na Stripe', async () => {
      const { customer, subscription } = await subscribedUser('pro')
      fake.removeCustomer(customer)

      const response = await sendEvent('customer.subscription.deleted', subscription)

      expect(response.statusCode).toBe(200)
      expect((await readUser())?.plan).toBe('free')
    })

    it('pede reenvio quando a Stripe não responde, sem mexer no plano', async () => {
      const { subscription } = await subscribedUser('pro')
      fake.failOn('subscriptions.list')

      const response = await sendEvent('customer.subscription.updated', subscription)

      expect(response.statusCode).toBe(500)
      expect((await readUser())?.plan).toBe('pro')
    })
  })

  describe('exclusão de conta', () => {
    it.each(['active', 'trialing', 'past_due', 'unpaid', 'paused'] as const)(
      'cancela a assinatura %s antes de excluir',
      async (status) => {
        await subscribedUser('pro', status)

        expect((await deleteAccount()).statusCode).toBe(204)
        expect(fake.liveSubscriptions()).toHaveLength(0)
        expect(await readUser()).toBeNull()
      },
    )

    it.each(['subscriptions.list', 'subscriptions.cancel'])(
      'mantém a conta se %s falhar, para a cobrança não ficar órfã',
      async (operation) => {
        await subscribedUser('pro')
        fake.failOn(operation)

        const response = await deleteAccount()

        expect(response.statusCode).toBe(502)
        expect(response.json().error).toContain('assinatura')
        expect(await readUser()).not.toBeNull()
      },
    )

    it('invalida a página de checkout que ficou aberta', async () => {
      const { url } = (await checkout('pro')).json()

      await deleteAccount()

      expect(fake.pay(url)).toBeNull()
    })

    it('não trava quando o cliente já não existe na Stripe', async () => {
      const { customer } = await subscribedUser('pro')
      fake.removeCustomer(customer)

      expect((await deleteAccount()).statusCode).toBe(204)
      expect(await readUser()).toBeNull()
    })
  })
})
