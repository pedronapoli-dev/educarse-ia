import Stripe from 'stripe'

export const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!, { apiVersion: '2026-11-18.endive' })

export const isMissingResource = (err: unknown): boolean =>
  err instanceof Error && 'code' in err && err.code === 'resource_missing'
