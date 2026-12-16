import { FastifyPluginAsync } from 'fastify'
import { type PaidPlan, readPriceIds } from '../lib/price-ids'
import { BillingPortalError, createSubscriptionUrl } from '../services/billingService'

export const checkoutRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.post<{ Body: { plan: PaidPlan } }>(
    '/checkout',
    {
      preHandler: [fastify.authenticate],
      schema: {
        body: {
          type: 'object',
          required: ['plan'],
          properties: {
            plan: { type: 'string', enum: ['basic', 'pro', 'max', 'beta'] },
          },
        },
      },
    },
    async (request, reply) => {
      const userId = request.user.sub
      const { plan } = request.body

      const priceId = readPriceIds()[plan]
      const frontendUrl = process.env.FRONTEND_URL ?? 'http://localhost:3000'

      try {
        return reply.send({ url: await createSubscriptionUrl(userId, priceId, frontendUrl) })
      } catch (err) {
        fastify.log.error({ userId, plan, err }, 'Falha ao iniciar assinatura')
        return reply.status(502).send({
          error: err instanceof BillingPortalError
            ? 'Você já tem uma assinatura, mas não conseguimos abrir a página para gerenciá-la. Tente novamente ou contate o suporte.'
            : 'Não foi possível iniciar o pagamento. Tente novamente.',
        })
      }
    },
  )
}
