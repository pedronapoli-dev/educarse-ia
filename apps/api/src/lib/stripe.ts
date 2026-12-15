import Stripe from 'stripe'

export const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!, { apiVersion: '2024-04-10' })

export const isMissingResource = (err: unknown): boolean =>
  err instanceof Error && 'code' in err && err.code === 'resource_missing'
