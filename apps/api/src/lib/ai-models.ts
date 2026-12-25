import type Anthropic from '@anthropic-ai/sdk'

// Models the product may call, with the prices that decide cost_usd in token_usage_log.
// Source: https://platform.claude.com/docs/en/about-claude/pricing, read 2026-12-21.
// Prices change: re-read the page on the day a model is switched.
export type AiModel = 'claude-sonnet-4-6' | 'claude-sonnet-5-5' | 'claude-haiku-5-5' | 'claude-opus-5-5'

interface ModelPricing {
  inputPerMTok:        number
  outputPerMTok:       number
  // Cache hit price as a fraction of the input price (0,1× on Sonnet 4.6, 0,05× on the 5.x models).
  cacheReadMultiplier: number
}

// Haiku 5.5 doubles in price above 100k prompt tokens (US$0,50/US$2,50); no operation sends that much.
const PRICING: Record<AiModel, ModelPricing> = {
  'claude-sonnet-4-6': { inputPerMTok: 3, outputPerMTok: 15, cacheReadMultiplier: 0.1 },
  'claude-sonnet-5-5': { inputPerMTok: 2, outputPerMTok: 10, cacheReadMultiplier: 0.05 },
  'claude-haiku-5-5':  { inputPerMTok: 0.1, outputPerMTok: 0.5, cacheReadMultiplier: 0.05 },
  'claude-opus-5-5':   { inputPerMTok: 4, outputPerMTok: 20, cacheReadMultiplier: 0.05 },
}

// Cache writes with the default 5-minute lifetime cost 1,25× the input price.
const CACHE_WRITE_MULTIPLIER = 1.25

export const DEFAULT_MODEL: AiModel = 'claude-sonnet-4-6'

// One entry per operation label (the same label written to token_usage_log). An operation without
// an entry runs on DEFAULT_MODEL. Move an operation only after an evaluation set
// shows that cost per accepted question improves without more false accepts.
const OPERATION_MODELS: Partial<Record<string, AiModel>> = {}

export const modelForOperation = (operation: string): AiModel => OPERATION_MODELS[operation] ?? DEFAULT_MODEL

export const computeCostUsd = (
  model: AiModel,
  usage: Pick<Anthropic.Usage, 'input_tokens' | 'output_tokens' | 'cache_read_input_tokens' | 'cache_creation_input_tokens'>,
): number => {
  const { inputPerMTok, outputPerMTok, cacheReadMultiplier } = PRICING[model]
  const inputCost = usage.input_tokens * inputPerMTok
    + (usage.cache_read_input_tokens ?? 0) * inputPerMTok * cacheReadMultiplier
    + (usage.cache_creation_input_tokens ?? 0) * inputPerMTok * CACHE_WRITE_MULTIPLIER
  return (inputCost + usage.output_tokens * outputPerMTok) / 1_000_000
}
