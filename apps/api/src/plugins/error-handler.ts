import fp from 'fastify-plugin'
import type { FastifyError, FastifyPluginAsync, FastifySchemaValidationError } from 'fastify'
import { PublicError } from '../lib/public-error'
import { reportServerError } from '../lib/monitoring'

const INTERNAL_ERROR = 'Erro interno. Tente novamente em instantes.'

const MESSAGES_BY_STATUS: Record<number, string> = {
  413: 'Arquivo ou conteúdo grande demais.',
  415: 'Tipo de conteúdo não suportado.',
}

// /previous_blocks/0 → previous_blocks[0]
const toFieldPath = (instancePath: string): string =>
  instancePath
    .split('/')
    .filter(Boolean)
    .reduce((path, segment) => /^\d+$/.test(segment) ? `${path}[${segment}]` : path ? `${path}.${segment}` : segment, '')

const describeRule = ({ keyword, params }: FastifySchemaValidationError): string => {
  const limit = params.limit as number | undefined
  switch (keyword) {
    case 'required':             return 'campo obrigatório.'
    case 'maxItems':             return `no máximo ${limit} itens.`
    case 'minItems':             return `no mínimo ${limit} itens.`
    case 'maxLength':            return `no máximo ${limit} caracteres.`
    case 'minLength':            return `no mínimo ${limit} caracteres.`
    case 'maximum':              return `no máximo ${limit}.`
    case 'minimum':              return `no mínimo ${limit}.`
    case 'enum':                 return 'valor não permitido.'
    case 'type':                 return 'tipo inválido.'
    case 'format':               return 'formato inválido.'
    case 'additionalProperties': return 'campo não permitido.'
    default:                     return 'valor inválido.'
  }
}

const describeValidation = (failure: FastifySchemaValidationError): string => {
  const missing = failure.keyword === 'required' ? `/${failure.params.missingProperty as string}` : ''
  const extra = failure.keyword === 'additionalProperties' ? `/${failure.params.additionalProperty as string}` : ''
  const field = toFieldPath(`${failure.instancePath}${missing}${extra}`) || 'requisição'
  return `${field}: ${describeRule(failure)}`
}

const errorHandlerPluginFn: FastifyPluginAsync = async (fastify) => {
  fastify.setErrorHandler<FastifyError | PublicError>((error, request, reply) => {
    if (error instanceof PublicError) {
      if (error.statusCode >= 500) {
        request.log.error({ err: error }, 'Falha em serviço externo')
        reportServerError(error)
      }
      return reply.status(error.statusCode).send({ error: error.message })
    }

    const [firstFailure] = 'validation' in error && error.validation ? error.validation : []
    if (firstFailure) {
      return reply.status(400).send({ error: describeValidation(firstFailure) })
    }

    const statusCode = error.statusCode ?? 500
    if (statusCode >= 400 && statusCode < 500) {
      return reply.status(statusCode).send({ error: MESSAGES_BY_STATUS[statusCode] ?? 'Requisição inválida.' })
    }

    request.log.error({ err: error }, 'Erro não tratado na requisição')
    reportServerError(error)
    return reply.status(500).send({ error: INTERNAL_ERROR })
  })

  fastify.setNotFoundHandler((_request, reply) => reply.status(404).send({ error: 'Rota não encontrada.' }))
}

export const errorHandlerPlugin = fp(errorHandlerPluginFn)
