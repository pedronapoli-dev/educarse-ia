import type Stripe from 'stripe'

/**
 * Stripe em memória: guarda clientes, sessões de checkout e assinaturas, para os
 * testes conferirem o que seria cobrado em vez de quais métodos foram chamados.
 */

interface FakeSubscription {
  id: string
  customer: string
  status: Stripe.Subscription.Status
  pause_collection: { behavior: 'void' } | null
  items: { data: { price: { id: string } }[] }
}

interface FakeSession {
  id: string
  customer: string | null
  status: 'open' | 'complete' | 'expired'
  created: number
  url: string
  subscription: string | null
  metadata: Record<string, string>
  priceId: string
  allowedPaymentMethodTypes: string[] | null
}

interface CreateSessionParams {
  customer?: string
  metadata: Record<string, string>
  line_items: { price: string }[]
  allowed_payment_method_types?: string[]
  payment_method_types?: unknown
}

const missing = (id: string) =>
  Object.assign(new Error(`No such customer: '${id}'`), { code: 'resource_missing' })

const createFakeStripe = () => {
  const customers = new Set<string>()
  const subscriptions = new Map<string, FakeSubscription>()
  const sessions = new Map<string, FakeSession>()
  const customersByIdempotencyKey = new Map<string, string>()
  const failures = new Map<string, Error>()
  let sequence = 0

  const nextId = (prefix: string) => `${prefix}_${Date.now()}_${++sequence}`

  // Toda chamada passa por aqui: cede a vez (como a rede faria) e permite simular falhas
  const call = async (operation: string) => {
    await new Promise(resolve => setImmediate(resolve))
    const failure = failures.get(operation)
    if (failure) throw failure
  }

  const assertCustomer = (id: string) => {
    if (!customers.has(id)) throw missing(id)
  }

  const addCustomer = () => {
    const id = nextId('cus')
    customers.add(id)
    return id
  }

  const addSubscription = (customer: string, priceId: string, status: Stripe.Subscription.Status = 'active') => {
    const subscription: FakeSubscription = {
      id: nextId('sub'), customer, status, pause_collection: null, items: { data: [{ price: { id: priceId } }] },
    }
    subscriptions.set(subscription.id, subscription)
    return subscription
  }

  const client = {
    customers: {
      create: async (_params: unknown, options?: { idempotencyKey?: string }) => {
        await call('customers.create')
        const key = options?.idempotencyKey
        const existing = key ? customersByIdempotencyKey.get(key) : undefined
        if (existing) return { id: existing }
        const id = addCustomer()
        if (key) customersByIdempotencyKey.set(key, id)
        return { id }
      },
      retrieve: async (id: string) => {
        await call('customers.retrieve')
        assertCustomer(id)
        return { id }
      },
    },
    subscriptions: {
      // Sem `status`, a Stripe devolve todas as que não foram canceladas
      list: async ({ customer, status }: { customer: string; status?: string }) => {
        await call('subscriptions.list')
        assertCustomer(customer)
        return {
          data: [...subscriptions.values()].filter(subscription =>
            subscription.customer === customer
            && (status ? subscription.status === status : subscription.status !== 'canceled')),
        }
      },
      retrieve: async (id: string) => {
        await call('subscriptions.retrieve')
        return subscriptions.get(id)
      },
      cancel: async (id: string) => {
        await call('subscriptions.cancel')
        const subscription = subscriptions.get(id)!
        subscription.status = 'canceled'
        return subscription
      },
    },
    checkout: {
      sessions: {
        create: async (params: CreateSessionParams) => {
          await call('checkout.sessions.create')
          // API 2026-09-30.endive and later answer 400 to this parameter
          if (params.payment_method_types !== undefined) {
            throw Object.assign(new Error('Received unknown parameter: payment_method_types'), { code: 'parameter_unknown' })
          }
          const { customer, metadata, line_items, allowed_payment_method_types } = params
          const id = nextId('cs')
          const session: FakeSession = {
            id, customer: customer ?? null, status: 'open', created: Math.floor(Date.now() / 1000),
            url: `https://checkout.stripe.com/${id}`, subscription: null, metadata, priceId: line_items[0].price,
            allowedPaymentMethodTypes: allowed_payment_method_types ?? null,
          }
          sessions.set(id, session)
          return { ...session }
        },
        list: async ({ customer, status }: { customer: string; status: string }) => {
          await call('checkout.sessions.list')
          assertCustomer(customer)
          return {
            data: [...sessions.values()]
              .filter(session => session.customer === customer && session.status === status)
              .map(session => ({ ...session })),
          }
        },
        retrieve: async (id: string) => {
          await call('checkout.sessions.retrieve')
          return { ...sessions.get(id)! }
        },
        expire: async (id: string) => {
          await call('checkout.sessions.expire')
          const session = sessions.get(id)!
          if (session.status !== 'open') throw new Error('Only open sessions can be expired')
          session.status = 'expired'
          return { ...session }
        },
      },
    },
    billingPortal: {
      sessions: {
        create: async ({ customer }: { customer: string }) => {
          await call('billingPortal.sessions.create')
          return { url: `https://billing.stripe.com/${customer}` }
        },
      },
    },
  }

  return {
    client,
    addCustomer,
    addSubscription,
    removeCustomer: (id: string) => { customers.delete(id) },
    failOn: (operation: string) => { failures.set(operation, new Error(`Stripe indisponível: ${operation}`)) },
    openSessions: () => [...sessions.values()].filter(session => session.status === 'open'),
    liveSubscriptions: () => [...subscriptions.values()].filter(subscription => subscription.status !== 'canceled'),
    /** O aluno paga a página de checkout. Devolve null se ela não aceita mais pagamento. */
    pay: (url: string) => {
      const session = [...sessions.values()].find(candidate => candidate.url === url)
      if (session?.status !== 'open') return null
      session.customer ??= addCustomer()
      session.status = 'complete'
      session.subscription = addSubscription(session.customer, session.priceId).id
      return { ...session }
    },
    reset: () => {
      customers.clear()
      subscriptions.clear()
      sessions.clear()
      customersByIdempotencyKey.clear()
      failures.clear()
    },
  }
}

export const fakeStripe = createFakeStripe()

/** Para `vi.mock('stripe', ...)`. A verificação de assinatura do webhook continua sendo a real. */
export const mockStripeModule = async (importOriginal: () => Promise<unknown>) => {
  // stripe ships CommonJS types (`export =`); Vitest exposes that export as the namespace's default.
  const { default: RealStripe } = await importOriginal() as { default: typeof import('stripe') }
  const FakeStripe = function () { return { ...fakeStripe.client, webhooks: RealStripe.webhooks } }
  return { default: Object.assign(FakeStripe, { webhooks: RealStripe.webhooks }) }
}
