import { FastifyPluginAsync } from 'fastify'
import { supabase } from '../lib/supabase'
import { getUserId } from '../plugins/auth'
import { closeBilling } from '../services/billingService'

export const accountRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.delete('/account', { preHandler: [fastify.authenticate] }, async (request, reply) => {
    const userId = getUserId(request)

    const { data: user, error: fetchErr } = await supabase
      .from('users').select('stripe_customer_id').eq('id', userId).single()
    if (fetchErr) return reply.status(500).send({ error: 'Erro ao buscar dados da conta.' })

    // Excluir a conta com a assinatura viva deixaria uma cobrança que o aluno não consegue mais cancelar
    if (user.stripe_customer_id) {
      try {
        await closeBilling(user.stripe_customer_id)
      } catch (err) {
        fastify.log.error({ userId, stripeCustomerId: user.stripe_customer_id, err }, 'Falha ao cancelar assinatura Stripe ao excluir conta')
        return reply.status(502).send({ error: 'Não foi possível cancelar sua assinatura, então a conta não foi excluída. Tente novamente em alguns minutos.' })
      }
    }

    const { error: deleteErr } = await supabase.auth.admin.deleteUser(userId)
    if (deleteErr) return reply.status(500).send({ error: 'Erro ao excluir conta.' })

    return reply.status(204).send()
  })
}
