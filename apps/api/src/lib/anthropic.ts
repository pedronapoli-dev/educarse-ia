import Anthropic from '@anthropic-ai/sdk'
import { recordBilledResponse } from './ai-billing'
import { supabase } from './supabase'

export const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY! })
export const MODEL = 'claude-sonnet-4-6'

export type AiResponseFailure = 'truncated' | 'refused' | 'unexpected'

const AI_FAILURE_MESSAGES: Record<AiResponseFailure, string> = {
  truncated:  'A resposta da IA ficou incompleta. Tente novamente.',
  refused:    'A IA não conseguiu processar este pedido. Revise o conteúdo e tente novamente.',
  unexpected: 'Resposta inesperada da IA. Tente novamente.',
}

// Upstream failure: surfaced as 502 so clients can tell it apart from a bug in this API.
export class AiResponseError extends Error {
  readonly statusCode = 502

  constructor(readonly failure: AiResponseFailure, readonly stopReason: string | null) {
    super(AI_FAILURE_MESSAGES[failure])
    this.name = 'AiResponseError'
  }
}

// The installed SDK types predate the `refusal` stop reason, so compare as a plain string.
const assertUsableStopReason = (label: string, stopReason: string | null): void => {
  if (stopReason === 'max_tokens') {
    console.warn(`[AI] ${label} — truncated at max_tokens`)
    throw new AiResponseError('truncated', stopReason)
  }
  if (stopReason === 'refusal') {
    console.warn(`[AI] ${label} — refused`)
    throw new AiResponseError('refused', stopReason)
  }
}

const extractText = (label: string, message: Anthropic.Message): string => {
  assertUsableStopReason(label, message.stop_reason)
  const textBlock = message.content.find(
    (block): block is Anthropic.TextBlock => block.type === 'text',
  )
  if (!textBlock) throw new AiResponseError('unexpected', message.stop_reason)
  return stripCodeFences(textBlock.text)
}

export const generateFromPdf = async (
  systemPrompt: string,
  userPrompt: string,
  pdfBase64: string,
  maxTokens = 8192
): Promise<string> => {
  // Document block for native PDF parsing — SDK 0.24.x doesn't type this, cast via unknown.
  const documentBlock = {
    type: 'document',
    source: { type: 'base64', media_type: 'application/pdf', data: pdfBase64 },
  } as unknown as Anthropic.Messages.TextBlockParam

  const message = await anthropic.messages.create(
    {
      model: MODEL,
      max_tokens: maxTokens,
      system: systemPrompt,
      messages: [{ role: 'user', content: [documentBlock, { type: 'text', text: userPrompt }] }],
    },
    { headers: { 'anthropic-beta': 'pdfs-2024-09-25' } }
  )
  logUsage('generateFromPdf', message.usage)
  return extractText('generateFromPdf', message)
}

export const parseJsonResponse = <T>(response: string, label: string): T => {
  try { return JSON.parse(response) as T }
  catch { throw new Error(`Falha ao parsear ${label} da IA. Tente novamente.`) }
}

export const generate = async (
  systemPrompt: string,
  userPrompt: string,
  maxTokens = 4096
): Promise<string> => {
  const message = await anthropic.messages.create({
    model: MODEL,
    max_tokens: maxTokens,
    system: systemPrompt,
    messages: [{ role: 'user', content: userPrompt }],
  })
  logUsage('generate', message.usage)
  return extractText('generate', message)
}

const runTool = async (
  block: Anthropic.ToolUseBlock,
  toolExecutor: (name: string, input: unknown) => Promise<unknown>,
): Promise<Anthropic.ToolResultBlockParam> => {
  try {
    const output = await toolExecutor(block.name, block.input)
    return { type: 'tool_result', tool_use_id: block.id, content: JSON.stringify(output) }
  } catch (error: unknown) {
    // Report the failure to the model instead of aborting the whole generation.
    console.warn(`[AI] tool ${block.name} failed:`, error)
    return {
      type:        'tool_result',
      tool_use_id: block.id,
      content:     `Tool ${block.name} failed. Continue with the data provided in the prompt.`,
      is_error:    true,
    }
  }
}

// Agentic loop with tool_use support.
// Each tool call re-sends the full conversation — use sparingly.
// maxIterations caps the number of round-trips to control cost.
export const generateWithTools = async (
  systemPrompt: string,
  userPrompt: string,
  tools: Anthropic.Tool[],
  toolExecutor: (name: string, input: unknown) => Promise<unknown>,
  maxTokens: number,
  maxIterations = 4
): Promise<string> => {
  const messages: Anthropic.MessageParam[] = [
    { role: 'user', content: userPrompt },
  ]

  for (let iteration = 1; iteration <= maxIterations; iteration++) {
    const label = `generateWithTools:iter${iteration}`
    const response = await anthropic.messages.create({
      model: MODEL,
      max_tokens: maxTokens,
      system: systemPrompt,
      tools,
      messages,
    })
    logUsage(label, response.usage)

    if (response.stop_reason !== 'tool_use') return extractText(label, response)

    const toolUseBlocks = response.content.filter((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use')
    const results = await Promise.all(toolUseBlocks.map(block => runTool(block, toolExecutor)))

    messages.push({ role: 'assistant', content: response.content })
    messages.push({ role: 'user', content: results })
  }

  throw new Error('generateWithTools: limite de iterações atingido sem resposta final')
}

const logUsage = (label: string, usage: Anthropic.Usage): void => {
  recordBilledResponse()

  const cost = (usage.input_tokens * 3 + usage.output_tokens * 15) / 1_000_000
  console.info(`[AI] ${label} — in: ${usage.input_tokens} | out: ${usage.output_tokens} | ~$${cost.toFixed(5)}`)

  // Fire-and-forget: persiste no banco para o dashboard de auditoria.
  // Falhas são silenciosas — nunca bloqueiam a resposta ao usuário.
  supabase.from('token_usage_log').insert({
    operation:     label,
    model:         MODEL,
    input_tokens:  usage.input_tokens,
    output_tokens: usage.output_tokens,
    cost_usd:      cost,
  }).then(
    ({ error }) => { if (error) console.warn('[AI] logUsage DB error:', error.message) },
    (err: unknown) => { console.warn('[AI] logUsage insert failed:', err) },
  )
}

const stripCodeFences = (text: string): string => {
  const stripped = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '').trim()
  if (stripped !== text.trim() && looksLikeJSON(stripped)) return stripped

  const fenceMatch = text.match(/```(?:json)?\s*\n?([\s\S]*?)\n?\s*```/)
  if (fenceMatch) return fenceMatch[1].trim()

  const objStart = text.indexOf('{')
  const arrStart = text.indexOf('[')

  if (objStart === -1 && arrStart === -1) return text.trim()

  if (arrStart !== -1 && (objStart === -1 || arrStart < objStart)) {
    const lastBracket = text.lastIndexOf(']')
    if (lastBracket > arrStart) return text.slice(arrStart, lastBracket + 1)
  }

  if (objStart !== -1) {
    const lastBrace = text.lastIndexOf('}')
    if (lastBrace > objStart) return text.slice(objStart, lastBrace + 1)
  }

  return text.trim()
}

const looksLikeJSON = (text: string): boolean => {
  const t = text.trimStart()
  return t.startsWith('{') || t.startsWith('[')
}
