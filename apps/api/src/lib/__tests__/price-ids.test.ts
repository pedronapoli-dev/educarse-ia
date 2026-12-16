import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { planForPrice, readPriceIds } from '../price-ids'

const PRICE_ENVS = {
  STRIPE_PRICE_ID_BASIC: 'price_basic',
  STRIPE_PRICE_ID_PRO:   'price_pro',
  STRIPE_PRICE_ID_MAX:   'price_max',
  STRIPE_PRICE_ID_BETA:  'price_beta',
}

describe('price ids', () => {
  beforeEach(() => {
    for (const [name, value] of Object.entries(PRICE_ENVS)) vi.stubEnv(name, value)
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('maps every configured price to its plan', () => {
    expect(readPriceIds()).toEqual({ basic: 'price_basic', pro: 'price_pro', max: 'price_max', beta: 'price_beta' })
  })

  it.each(Object.keys(PRICE_ENVS))('fails when %s is missing', (name) => {
    vi.stubEnv(name, '')
    expect(() => readPriceIds()).toThrow(name)
  })

  it('fails when two plans share a price', () => {
    vi.stubEnv('STRIPE_PRICE_ID_MAX', 'price_pro')
    expect(() => readPriceIds()).toThrow(/STRIPE_PRICE_ID_PRO.*STRIPE_PRICE_ID_MAX|STRIPE_PRICE_ID_MAX.*STRIPE_PRICE_ID_PRO/)
  })

  it('finds the plan of a known price', () => {
    expect(planForPrice('price_max')).toBe('max')
  })

  it.each([['price_legacy'], [undefined], ['']])('an unknown price (%s) has no plan', (priceId) => {
    expect(planForPrice(priceId)).toBeUndefined()
  })
})
