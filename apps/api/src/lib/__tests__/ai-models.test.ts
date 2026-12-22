/**
 * Unit tests for apps/api/src/lib/ai-models.ts
 *
 * Prices come from the platform pricing page (read 2026-12-21). The expected
 * costs below are hand-computed from those prices, not from the implementation.
 */

import { describe, it, expect } from 'vitest'
import { computeCostUsd, modelForOperation, DEFAULT_MODEL } from '../ai-models'

const usage = (overrides: Partial<{ input_tokens: number; output_tokens: number; cache_read_input_tokens: number | null; cache_creation_input_tokens: number | null }> = {}) => ({
  input_tokens: 0, output_tokens: 0, cache_read_input_tokens: null, cache_creation_input_tokens: null, ...overrides,
})

describe('modelForOperation', () => {
  it('keeps every operation on the default model until an experiment moves it', () => {
    expect(modelForOperation('exercises:generate')).toBe(DEFAULT_MODEL)
    expect(modelForOperation('exercises:review')).toBe(DEFAULT_MODEL)
    expect(modelForOperation('plan:generate')).toBe(DEFAULT_MODEL)
    expect(modelForOperation('anything-else')).toBe(DEFAULT_MODEL)
  })
})

describe('computeCostUsd', () => {
  it('matches the measured Sonnet 4.6 pair (3.784 in / 1.903 out ≈ US$0,0399)', () => {
    expect(computeCostUsd('claude-sonnet-4-6', usage({ input_tokens: 3784, output_tokens: 1903 }))).toBeCloseTo(0.039897, 6)
  })

  it('uses the price of the model that answered', () => {
    const tokens = usage({ input_tokens: 1_000_000, output_tokens: 1_000_000 })
    expect(computeCostUsd('claude-sonnet-4-6', tokens)).toBeCloseTo(18, 6)
    expect(computeCostUsd('claude-sonnet-5-5', tokens)).toBeCloseTo(12, 6)
    expect(computeCostUsd('claude-haiku-5-5', tokens)).toBeCloseTo(0.6, 6)
    expect(computeCostUsd('claude-opus-5-5', tokens)).toBeCloseTo(24, 6)
  })

  it('bills cache reads at 0,1× the input price on Sonnet 4.6 and 0,05× on the 5.x models', () => {
    const tokens = usage({ cache_read_input_tokens: 1_000_000 })
    expect(computeCostUsd('claude-sonnet-4-6', tokens)).toBeCloseTo(0.3, 6)
    expect(computeCostUsd('claude-sonnet-5-5', tokens)).toBeCloseTo(0.1, 6)
  })

  it('bills 5-minute cache writes at 1,25× the input price', () => {
    expect(computeCostUsd('claude-sonnet-4-6', usage({ cache_creation_input_tokens: 1_000_000 }))).toBeCloseTo(3.75, 6)
  })
})
