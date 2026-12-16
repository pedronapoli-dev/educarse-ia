import { FastifyPluginAsync } from 'fastify'
import type Stripe from 'stripe'
import { stripe } from '../lib/stripe'
import { syncPlan } from '../services/billingService'

interface BillingChange {
  customerId: string
  userId?: string
}

const readBillingChange = (event: Stripe.Event): BillingChange | null => {
  switch (event.type) {
    case 'checkout.session.completed': {
      const { customer, metadata } = event.data.object
      if (!customer || !metadata?.user_id) return null
      return { customerId: customer as string, userId: metadata.user_id }
    }
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted':
      return { customerId: event.data.object.customer as string }
    default:
      return null
  }
}

export const webhookRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.post('/stripe', { config: { rawBody: true } }, async (request, reply) => {
    const sig = request.headers['stripe-signature'] as string
    let event: Stripe.Event
    try { event = stripe.webhooks.constructEvent(request.rawBody ?? Buffer.alloc(0), sig, process.env.STRIPE_WEBHOOK_SECRET!) }
    catch { return reply.status(400).send({ error: 'Assinatura inválida' }) }

    const change = readBillingChange(event)
    if (!change) return { received: true }

    try {
      const { userFound, openSubscriptions, unknownPrices } = await syncPlan(change.customerId, change.userId)
      // Reenviar não resolveria estes dois casos: alguém precisa olhar
      if (change.userId && !userFound) {
        fastify.log.error({ eventId: event.id, ...change }, 'Checkout pago por um usuário que não existe')
      }
      if (openSubscriptions > 1) {
        fastify.log.error({ eventId: event.id, ...change, openSubscriptions }, 'Cliente com mais de uma assinatura')
      }
      if (unknownPrices.length > 0) {
        fastify.log.error({ eventId: event.id, ...change, unknownPrices }, 'Assinatura com preço que não é de nenhum plano')
      }
    } catch (err) {
      // Qualquer status fora de 2xx faz a Stripe reenviar o evento
      fastify.log.error({ eventId: event.id, ...change, err }, 'Falha ao processar evento da Stripe')
      return reply.status(500).send({ error: 'Erro ao processar evento.' })
    }

    return { received: true }
  })
}
