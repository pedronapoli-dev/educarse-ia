/**
 * Unit tests for apps/api/src/lib/anthropic.ts
 *
 * parseJsonResponse is a pure exported function tested directly. generate() and
 * generateWithTools() use the module-level Anthropic client instance, so
 * @anthropic-ai/sdk is mocked at module level via vi.hoisted() + vi.mock().
 * Tests cover: JSON parsing success/failure, code-fence stripping, non-text
 * block rejection, and the agentic loop termination paths (end_turn, tool_use
 * round-trip, max iterations exceeded).
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'

// ── Mock @anthropic-ai/sdk ────────────────────────────────────────────────────

const { mockCreate, mockInsert } = vi.hoisted(() => ({
  mockCreate: vi.fn(),
  mockInsert: vi.fn(),
}))

vi.mock('@anthropic-ai/sdk', () => ({
  default: class MockAnthropic {
    // Only the streaming path exists: a non-streaming create() call fails the test.
    messages = {
      stream: (params: unknown, options?: unknown) => ({ finalMessage: () => mockCreate(params, options) }),
    }
  },
}))

// Usage logging is a side effect; this unit suite must never reach a database.
vi.mock('../supabase', () => ({
  supabase: {
    from: (table: string) => ({ insert: (row: unknown) => { mockInsert(table, row); return Promise.resolve({ error: null }) } }),
  },
}))

// ── Imports após mock ─────────────────────────────────────────────────────────

import { parseJsonResponse, generate, generateWithTools, generateFromPdf, AiResponseError } from '../anthropic'

// ── Helpers ───────────────────────────────────────────────────────────────────

const textResponse = (text: string, stopReason = 'end_turn') => ({
  stop_reason: stopReason,
  content: [{ type: 'text', text }],
  usage: { input_tokens: 10, output_tokens: 20 },
})

const toolUseResponse = (toolName: string, toolId: string, input: unknown) => ({
  stop_reason: 'tool_use',
  content: [
    { type: 'tool_use', id: toolId, name: toolName, input },
  ],
  usage: { input_tokens: 10, output_tokens: 20 },
})

beforeEach(() => { vi.clearAllMocks() })

// ── usage log ─────────────────────────────────────────────────────────────────

describe('usage log', () => {
  it('grava o rótulo da operação, o usuário e o plano informados pelo chamador', async () => {
    mockCreate.mockResolvedValueOnce(textResponse('{"ok":true}'))

    await generate('system', 'user', 512, { operation: 'exercises:generate', userId: 'u1', planId: 'p1' })

    expect(mockInsert).toHaveBeenCalledWith('token_usage_log', expect.objectContaining({
      operation: 'exercises:generate', user_id: 'u1', plan_id: 'p1', input_tokens: 10, output_tokens: 20,
    }))
  })

  it('mantém o rótulo antigo e deixa usuário e plano nulos quando o chamador não informa', async () => {
    mockCreate.mockResolvedValueOnce(textResponse('{"ok":true}'))

    await generate('system', 'user')

    expect(mockInsert).toHaveBeenCalledWith('token_usage_log', expect.objectContaining({
      operation: 'generate', user_id: null, plan_id: null,
    }))
  })

  it('rotula o PDF e cada volta do loop com a operação do chamador', async () => {
    mockCreate.mockResolvedValueOnce(textResponse('{"ok":true}'))
    await generateFromPdf('system', 'user', 'AAAA', 8192, { operation: 'parse-subject:pdf' })

    mockCreate.mockResolvedValueOnce(toolUseResponse('get_plan_context', 't1', {}))
    mockCreate.mockResolvedValueOnce(textResponse('{"ok":true}'))
    await generateWithTools('system', 'user', [], async () => ({}), 1024, 3, { operation: 'checkin', userId: 'u1', planId: 'p1' })

    const operations = mockInsert.mock.calls.map(([, row]) => (row as { operation: string }).operation)
    expect(operations).toEqual(['parse-subject:pdf', 'checkin', 'checkin'])
  })
})

// ── parseJsonResponse ─────────────────────────────────────────────────────────

describe('parseJsonResponse', () => {
  it('parseia JSON válido e retorna o objeto tipado', () => {
    // given
    const json = '{"name":"Cálculo I","topics":["Limites"]}'
    // when
    const result = parseJsonResponse<{ name: string; topics: string[] }>(json, 'ementa')
    // then
    expect(result.name).toBe('Cálculo I')
    expect(result.topics).toEqual(['Limites'])
  })

  it('parseia array JSON válido', () => {
    // given
    const json = '[{"id":1},{"id":2}]'
    // when
    const result = parseJsonResponse<{ id: number }[]>(json, 'exercícios')
    // then
    expect(result).toHaveLength(2)
    expect(result[0].id).toBe(1)
  })

  it('lança AiResponseError 502 (invalid) quando o JSON é inválido', () => {
    // given
    const invalid = 'isso não é json {'
    // when / then
    expect(() => parseJsonResponse(invalid, 'diagnóstico')).toThrow(AiResponseError)
    expect(() => parseJsonResponse(invalid, 'diagnóstico'))
      .toThrow(expect.objectContaining({ statusCode: 502, failure: 'invalid' }))
  })

  it('lança AiResponseError quando a string está vazia', () => {
    expect(() => parseJsonResponse('', 'plano')).toThrow(AiResponseError)
  })
})

// ── generate ──────────────────────────────────────────────────────────────────

describe('generate', () => {
  it('lança AiResponseError 502 quando a resposta é cortada em max_tokens', async () => {
    mockCreate.mockResolvedValueOnce(textResponse('{"incompleto": ', 'max_tokens'))

    const failure = await generate('system', 'user').catch((error: unknown) => error)

    expect(failure).toBeInstanceOf(AiResponseError)
    expect(failure).toMatchObject({ failure: 'truncated', statusCode: 502 })
  })

  it('lança AiResponseError quando a IA recusa o pedido', async () => {
    mockCreate.mockResolvedValueOnce(textResponse('', 'refusal'))

    await expect(generate('system', 'user')).rejects.toMatchObject({ failure: 'refused' })
  })

  it('retorna o texto do bloco quando stop_reason é end_turn', async () => {
    // given
    mockCreate.mockResolvedValueOnce(textResponse('{"resultado":"ok"}'))
    // when
    const result = await generate('system', 'user')
    // then
    expect(result).toBe('{"resultado":"ok"}')
  })

  it('remove code fences de respostas com ```json...```', async () => {
    // given
    const withFences = '```json\n{"key":"value"}\n```'
    mockCreate.mockResolvedValueOnce(textResponse(withFences))
    // when
    const result = await generate('system', 'user')
    // then
    expect(result).toBe('{"key":"value"}')
  })

  it('remove code fences simples de respostas com ```...```', async () => {
    // given
    mockCreate.mockResolvedValueOnce(textResponse('```\n[1,2,3]\n```'))
    // when
    const result = await generate('system', 'user')
    // then
    expect(result).toBe('[1,2,3]')
  })

  it('lança erro quando o bloco de conteúdo não é do tipo `text`', async () => {
    // given
    mockCreate.mockResolvedValueOnce({
      stop_reason: 'end_turn',
      content: [{ type: 'tool_use', id: 'tu_1', name: 'some_tool', input: {} }],
      usage: { input_tokens: 5, output_tokens: 5 },
    })
    // when / then
    await expect(generate('system', 'user')).rejects.toThrow('Resposta inesperada da IA')
  })

  it('passa maxTokens correto para a API', async () => {
    // given
    mockCreate.mockResolvedValueOnce(textResponse('{}'))
    // when
    await generate('system', 'user', 512)
    // then
    expect(mockCreate).toHaveBeenCalledWith(expect.objectContaining({ max_tokens: 512 }), undefined)
  })

  it('gera planos longos (60k max_tokens) por streaming e devolve o texto final', async () => {
    // given
    mockCreate.mockResolvedValueOnce(textResponse('{"title":"Plano"}'))
    // when
    const result = await generate('system', 'user', 60_000)
    // then
    expect(result).toBe('{"title":"Plano"}')
    expect(mockCreate).toHaveBeenCalledWith(expect.objectContaining({ max_tokens: 60_000 }), undefined)
  })
})

// ── generateFromPdf ───────────────────────────────────────────────────────────

describe('generateFromPdf', () => {
  it('envia document block com type=document e media_type=application/pdf', async () => {
    // given
    mockCreate.mockResolvedValueOnce(textResponse('{"name":"Cálculo I"}'))
    const pdfBase64 = Buffer.from('%PDF-1.4').toString('base64')
    // when
    await generateFromPdf('system', 'user', pdfBase64)
    // then
    const [params] = mockCreate.mock.calls[0]
    const content = params.messages[0].content as unknown[]
    expect(content[0]).toMatchObject({
      type: 'document',
      source: { type: 'base64', media_type: 'application/pdf', data: pdfBase64 },
    })
    expect(content[1]).toMatchObject({ type: 'text', text: 'user' })
  })

  it('envia o PDF sem header beta (o suporte a PDF não é mais beta)', async () => {
    // given
    mockCreate.mockResolvedValueOnce(textResponse('[]'))
    // when
    await generateFromPdf('system', 'user', 'base64data')
    // then
    const [, options] = mockCreate.mock.calls[0]
    expect(options).toBeUndefined()
  })

  it('retorna o texto stripado de code fences', async () => {
    // given
    mockCreate.mockResolvedValueOnce(textResponse('```json\n[{"name":"Física"}]\n```'))
    // when
    const result = await generateFromPdf('system', 'user', 'base64data')
    // then
    expect(result).toBe('[{"name":"Física"}]')
  })

  it('lança erro quando o bloco de conteúdo não é do tipo text', async () => {
    // given
    mockCreate.mockResolvedValueOnce({
      stop_reason: 'end_turn',
      content: [{ type: 'tool_use', id: 'tu_1', name: 'tool', input: {} }],
      usage: { input_tokens: 5, output_tokens: 5 },
    })
    // when / then
    await expect(generateFromPdf('system', 'user', 'base64')).rejects.toThrow('Resposta inesperada da IA')
  })

  it('passa maxTokens correto para a API', async () => {
    // given
    mockCreate.mockResolvedValueOnce(textResponse('[]'))
    // when
    await generateFromPdf('system', 'user', 'base64', 1024)
    // then
    expect(mockCreate).toHaveBeenCalledWith(
      expect.objectContaining({ max_tokens: 1024 }),
      undefined
    )
  })
})

// ── generateWithTools ─────────────────────────────────────────────────────────

describe('generateWithTools', () => {
  const tools: never[] = []
  const toolExecutor = vi.fn()

  it('retorna o texto imediatamente quando stop_reason é end_turn na primeira iteração', async () => {
    // given
    mockCreate.mockResolvedValueOnce(textResponse('{"resultado":"diagnóstico"}'))
    // when
    const result = await generateWithTools('system', 'user', tools, toolExecutor, 1024)
    // then
    expect(result).toBe('{"resultado":"diagnóstico"}')
    expect(mockCreate).toHaveBeenCalledTimes(1)
    expect(toolExecutor).not.toHaveBeenCalled()
  })

  it('executa a ferramenta e retorna o texto na segunda iteração (tool_use → end_turn)', async () => {
    // given
    mockCreate
      .mockResolvedValueOnce(toolUseResponse('get_plan_context', 'tu_abc', { plan_id: 'p1' }))
      .mockResolvedValueOnce(textResponse('{"resultado":"recalibrado"}'))
    toolExecutor.mockResolvedValueOnce({ topics_done: ['Limites'] })
    // when
    const result = await generateWithTools('system', 'user', tools, toolExecutor, 2048, 3)
    // then
    expect(result).toBe('{"resultado":"recalibrado"}')
    expect(toolExecutor).toHaveBeenCalledWith('get_plan_context', { plan_id: 'p1' })
    expect(mockCreate).toHaveBeenCalledTimes(2)
  })

  it('lança erro quando maxIterations é atingido sem end_turn', async () => {
    // given: always returns tool_use, never end_turn
    mockCreate.mockResolvedValue(toolUseResponse('tool', 'tu_1', {}))
    toolExecutor.mockResolvedValue({})
    // when / then
    await expect(
      generateWithTools('system', 'user', tools, toolExecutor, 1024, 2)
    ).rejects.toThrow('limite de iterações atingido')
  })

  it('lança AiResponseError quando a resposta final é cortada em max_tokens', async () => {
    mockCreate.mockResolvedValueOnce(textResponse('{"parcial": ', 'max_tokens'))

    await expect(
      generateWithTools('system', 'user', tools, toolExecutor, 1024)
    ).rejects.toMatchObject({ failure: 'truncated' })
  })

  it('devolve a falha da ferramenta ao modelo com is_error e continua', async () => {
    mockCreate
      .mockResolvedValueOnce(toolUseResponse('get_plan_context', 'tu_err', {}))
      .mockResolvedValueOnce(textResponse('{"resultado":"sem dados extras"}'))
    toolExecutor.mockRejectedValueOnce(new Error('Plan not found: secret-id'))
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)

    const result = await generateWithTools('system', 'user', tools, toolExecutor, 1024, 3)

    expect(result).toBe('{"resultado":"sem dados extras"}')
    const secondRequest = mockCreate.mock.calls[1][0] as { messages: { role: string; content: unknown }[] }
    const toolResults = secondRequest.messages[secondRequest.messages.length - 1].content as { is_error?: boolean; content: string }[]
    expect(toolResults[0]).toMatchObject({ type: 'tool_result', tool_use_id: 'tu_err', is_error: true })
    expect(toolResults[0].content).not.toContain('secret-id')
  })

  it('lança erro quando end_turn não contém bloco de texto', async () => {
    // given
    mockCreate.mockResolvedValueOnce({
      stop_reason: 'end_turn',
      content: [],
      usage: { input_tokens: 5, output_tokens: 0 },
    })
    // when / then
    await expect(
      generateWithTools('system', 'user', tools, toolExecutor, 1024)
    ).rejects.toThrow('Resposta inesperada da IA')
  })
})

// ── structured output ─────────────────────────────────────────────────────────

describe('saída estruturada', () => {
  const schema = { type: 'object', properties: { question: { type: 'string' } }, required: ['question'], additionalProperties: false }

  it('envia o schema em output_config e devolve o texto sem cortar blocos de código dentro do JSON', async () => {
    const reply = JSON.stringify({ question: 'O que imprime?\n```js\nconsole.log(1)\n```' })
    mockCreate.mockResolvedValueOnce(textResponse(reply))

    const response = await generate('system', 'user', 512, undefined, schema)

    expect(response).toBe(reply)
    expect(mockCreate.mock.calls[0][0]).toMatchObject({ output_config: { format: { type: 'json_schema', schema } } })
  })

  it('não envia output_config quando o chamador não pede schema', async () => {
    mockCreate.mockResolvedValueOnce(textResponse('{"ok":true}'))

    await generate('system', 'user')

    expect(mockCreate.mock.calls[0][0]).not.toHaveProperty('output_config')
  })

  it('continua recusando resposta truncada', async () => {
    mockCreate.mockResolvedValueOnce(textResponse('{"question":"O que', 'max_tokens'))

    await expect(generate('system', 'user', 512, undefined, schema)).rejects.toMatchObject({ failure: 'truncated' })
  })
})
