/**
 * Falha cuja mensagem já está pronta para o aluno ler (pt-BR). O error handler
 * responde com o statusCode dela e `{ error: message }`.
 */
export class PublicError extends Error {
  constructor(readonly statusCode: number, message: string) {
    super(message)
    this.name = 'PublicError'
  }
}
