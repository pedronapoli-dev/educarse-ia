import Anthropic from '@anthropic-ai/sdk'
import { recordBilledResponse } from './ai-billing'
import { computeCostUsd, modelForOperation, type AiModel } from './ai-models'
import { AiResponseError } from './ai-response-error'
import { supabase } from './supabase'

export const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY! })

export { AiResponseError, type AiResponseFailure } from './ai-response-error'

// Who and what a call is for, written to token_usage_log. The operation is a fixed label
// ("exercises:review"), never user text: the repo and the log are read by people other than the student.
export interface UsageContext {
  operation: string
  userId?:   string
  planId?:   string
}

export type JsonSchema = Anthropic.JSONOutputFormat['schema']

const assertUsableStopReason = (label: string, stopReason: Anthropic.StopReason | null): void => {
  if (stopReason === 'max_tokens') {
    console.warn(`[AI] ${label} — truncated at max_tokens`)
    throw new AiResponseError('truncated', stopReason)
  }
  if (stopReason === 'refusal') {
    console.warn(`[AI] ${label} — refused`)
    throw new AiResponseError('refused', stopReason)
  }
}

// A reply constrained by a schema is already JSON and is returned untouched: fence stripping
// would cut the response down to a code block quoted inside one of its strings.
const extractText = (label: string, message: Anthropic.Message, schema?: JsonSchema): string => {
  assertUsableStopReason(label, message.stop_reason)
  const textBlock = message.content.find(
    (block): block is Anthropic.TextBlock => block.type === 'text',
  )
  if (!textBlock) throw new AiResponseError('unexpected', message.stop_reason)
  return schema ? textBlock.text : stripCodeFences(textBlock.text)
}

// Every call streams and waits for the final message: plan generation asks for up to
// tens of thousands of output tokens, which the SDK refuses to send as one blocking
// request. Callers get the same Message either way.
const createMessage = (params: Anthropic.MessageCreateParamsNonStreaming): Promise<Anthropic.Message> =>
  anthropic.messages.stream(params).finalMessage()

export const generateFromPdf = async (
  systemPrompt: string,
  userPrompt: string,
  pdfBase64: string,
  maxTokens = 8192,
  usage?: UsageContext,
): Promise<string> => {
  const documentBlock: Anthropic.DocumentBlockParam = {
    type: 'document',
    source: { type: 'base64', media_type: 'application/pdf', data: pdfBase64 },
  }

  const model = modelForOperation(usage?.operation ?? 'generateFromPdf')
  const message = await createMessage({
    model,
    max_tokens: maxTokens,
    system: systemPrompt,
    messages: [{ role: 'user', content: [documentBlock, { type: 'text', text: userPrompt }] }],
  })
  logUsage('generateFromPdf', model, message.usage, usage)
  return extractText('generateFromPdf', message)
}

export const parseJsonResponse = <T>(response: string, label: string): T => {
  try { return JSON.parse(response) as T }
  catch {
    console.warn(`[AI] ${label} — response is not valid JSON`)
    throw new AiResponseError('invalid', null)
  }
}

export const generate = async (
  systemPrompt: string,
  userPrompt: string,
  maxTokens = 4096,
  usage?: UsageContext,
  schema?: JsonSchema,
): Promise<string> => {
  const model = modelForOperation(usage?.operation ?? 'generate')
  const message = await createMessage({
    model,
    max_tokens: maxTokens,
    system: systemPrompt,
    messages: [{ role: 'user', content: userPrompt }],
    ...(schema && { output_config: { format: { type: 'json_schema', schema } } }),
  })
  logUsage('generate', model, message.usage, usage)
  return extractText('generate', message, schema)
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
  maxIterations = 4,
  usage?: UsageContext,
): Promise<string> => {
  const model = modelForOperation(usage?.operation ?? 'generateWithTools')
  const messages: Anthropic.MessageParam[] = [
    { role: 'user', content: userPrompt },
  ]

  for (let iteration = 1; iteration <= maxIterations; iteration++) {
    const label = `generateWithTools:iter${iteration}`
    const response = await createMessage({
      model,
      max_tokens: maxTokens,
      system: systemPrompt,
      tools,
      messages,
    })
    logUsage(label, model, response.usage, usage)

    if (response.stop_reason !== 'tool_use') return extractText(label, response)

    const toolUseBlocks = response.content.filter((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use')
    const results = await Promise.all(toolUseBlocks.map(block => runTool(block, toolExecutor)))

    messages.push({ role: 'assistant', content: response.content })
    messages.push({ role: 'user', content: results })
  }

  throw new Error('generateWithTools: limite de iterações atingido sem resposta final')
}

const logUsage = (label: string, model: AiModel, usage: Anthropic.Usage, context?: UsageContext): void => {
  recordBilledResponse()

  const cost = computeCostUsd(model, usage)
  console.info(`[AI] ${label} (${model}) — in: ${usage.input_tokens} | out: ${usage.output_tokens} | ~$${cost.toFixed(5)}`)

  // Fire-and-forget: persiste no banco para o dashboard de auditoria.
  // Falhas são silenciosas — nunca bloqueiam a resposta ao usuário.
  supabase.from('token_usage_log').insert({
    operation:     context?.operation ?? label,
    user_id:       context?.userId ?? null,
    plan_id:       context?.planId ?? null,
    model,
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
