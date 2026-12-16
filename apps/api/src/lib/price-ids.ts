import type { UserPlan } from '@educarseia/types'

export type PaidPlan = Exclude<UserPlan, 'free'>

const PRICE_ENV_BY_PLAN: Record<PaidPlan, string> = {
  basic: 'STRIPE_PRICE_ID_BASIC',
  pro:   'STRIPE_PRICE_ID_PRO',
  max:   'STRIPE_PRICE_ID_MAX',
  beta:  'STRIPE_PRICE_ID_BETA',
}

const PAID_PLANS = Object.keys(PRICE_ENV_BY_PLAN) as PaidPlan[]

/**
 * Price ID da Stripe de cada plano pago. Lança se algum faltar ou se dois planos
 * dividirem o mesmo preço: o servidor chama na subida para não vender um plano errado.
 */
export const readPriceIds = (): Record<PaidPlan, string> => {
  const priceIds = {} as Record<PaidPlan, string>
  const planByPrice = new Map<string, PaidPlan>()

  for (const plan of PAID_PLANS) {
    const envName = PRICE_ENV_BY_PLAN[plan]
    const priceId = process.env[envName]
    if (!priceId) throw new Error(`Variável de ambiente ${envName} não definida`)

    const planWithSamePrice = planByPrice.get(priceId)
    if (planWithSamePrice) {
      throw new Error(`${PRICE_ENV_BY_PLAN[planWithSamePrice]} e ${envName} têm o mesmo Price ID`)
    }

    planByPrice.set(priceId, plan)
    priceIds[plan] = priceId
  }

  return priceIds
}

/** Plano pago de um Price ID, ou undefined se o preço não for de nenhum plano. */
export const planForPrice = (priceId: string | undefined): PaidPlan | undefined => {
  const priceIds = readPriceIds()
  return PAID_PLANS.find(plan => priceIds[plan] === priceId)
}
