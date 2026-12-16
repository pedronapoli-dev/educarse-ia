import { PublicError } from './public-error'

export type AiResponseFailure = 'truncated' | 'refused' | 'unexpected' | 'invalid'

const AI_FAILURE_MESSAGES: Record<AiResponseFailure, string> = {
  truncated:  'A resposta da IA ficou incompleta. Tente novamente.',
  refused:    'A IA não conseguiu processar este pedido. Revise o conteúdo e tente novamente.',
  unexpected: 'Resposta inesperada da IA. Tente novamente.',
  invalid:    'A IA devolveu uma resposta fora do formato esperado. Tente novamente.',
}

// Upstream failure: surfaced as 502 so clients can tell it apart from a bug in this API.
export class AiResponseError extends PublicError {
  constructor(readonly failure: AiResponseFailure, readonly stopReason: string | null) {
    super(502, AI_FAILURE_MESSAGES[failure])
    this.name = 'AiResponseError'
  }
}
