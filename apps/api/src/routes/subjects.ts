import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify'
import { supabase } from '../lib/supabase'
import { getUserId } from '../plugins/auth'
import {
  checkAndIncrementApiCall,
  checkPlansLimit,
  countUserPlans,
  getEmentarioSelectionLimit,
  getUserPlan,
  runWithApiCallRefund,
} from '../lib/limits'
import {
  completeEmentarioEntries,
  MAX_OCR_PAGES,
  MAX_PDF_PAGES,
  parseSubjectFromText,
  parseSubjectFromPdf,
  PdfProcessingError,
  saveSubject,
  saveSubjects,
} from '../services/subjectService'
import type { PdfProcessingErrorCode, SubjectParseOutcome } from '../services/subjectService'
import { MAX_EMENTARIO_ENTRY_CHARS, MAX_EMENTARIO_SELECTION, MAX_SUBJECT_TEXT_CHARS } from '@educarseia/types'
import { ID_PARAMS_SCHEMA, LABEL_SCHEMA, REQUIRED_LABEL_SCHEMA } from '../lib/request-schemas'
import type { SubjectSourceType, UserPlan } from '@educarseia/types'

const NULLABLE_LABEL_SCHEMA = { ...LABEL_SCHEMA, type: ['string', 'null'] }

type SubjectPatch = Partial<{ name: string; code: string | null; course: string | null; university: string | null; credits: number | null }>

const SUBJECT_PATCH_SCHEMA = {
  type: 'object',
  minProperties: 1,
  additionalProperties: false,
  properties: {
    name:       REQUIRED_LABEL_SCHEMA,
    code:       NULLABLE_LABEL_SCHEMA,
    course:     NULLABLE_LABEL_SCHEMA,
    university: NULLABLE_LABEL_SCHEMA,
    credits:    { type: ['integer', 'null'], minimum: 0, maximum: 100 },
  },
}

const MANUAL_TEXT_HINT = 'Você pode copiar o texto da ementa e usar a opção "Inserir texto".'

const OCR_BUSY_RETRY_AFTER_SECONDS = 60

const PDF_ERROR_RESPONSES: Record<PdfProcessingErrorCode, { status: number; error: string; message: string; hint: string }> = {
  PDF_SCANNED: {
    status: 422,
    error: 'Texto não reconhecido no PDF',
    message: 'Não conseguimos reconhecer texto neste PDF, mesmo analisando a imagem das páginas. Tente um arquivo mais nítido ou criado digitalmente.',
    hint: MANUAL_TEXT_HINT,
  },
  PDF_INVALID: {
    status: 422,
    error: 'PDF inválido',
    message: 'Não foi possível abrir este PDF. Ele pode estar corrompido ou protegido por senha.',
    hint: 'Remova a senha ou exporte o arquivo novamente. ' + MANUAL_TEXT_HINT,
  },
  PDF_TOO_LONG: {
    status: 413,
    error: 'PDF muito longo',
    message: `Conseguimos ler PDFs de até ${MAX_PDF_PAGES} páginas. Envie apenas as páginas das disciplinas que você quer estudar.`,
    hint: MANUAL_TEXT_HINT,
  },
  PDF_OCR_TOO_LONG: {
    status: 422,
    error: 'PDF escaneado muito longo',
    message: `Conseguimos ler PDFs escaneados de até ${MAX_OCR_PAGES} páginas. Envie apenas as páginas da disciplina.`,
    hint: MANUAL_TEXT_HINT,
  },
  PDF_OCR_FAILED: {
    status: 503,
    error: 'Leitura de PDF escaneado indisponível',
    message: 'Não conseguimos analisar este PDF escaneado agora. Tente novamente em alguns minutos.',
    hint: MANUAL_TEXT_HINT,
  },
  PDF_OCR_BUSY: {
    status: 503,
    error: 'Leitura de PDF escaneado ocupada',
    message: 'Muitos PDFs escaneados estão sendo analisados agora. Tente novamente em alguns minutos.',
    hint: MANUAL_TEXT_HINT,
  },
  PDF_EMENTARIO_UNRECOGNIZED: {
    status: 422,
    error: 'Ementário não reconhecido',
    message: 'Encontramos várias ementas neste documento, mas não conseguimos separar as disciplinas. Envie apenas as páginas da disciplina que você quer estudar.',
    hint: MANUAL_TEXT_HINT,
  },
}

const sendParseOutcome = async (
  reply: FastifyReply,
  userId: string,
  plan: UserPlan,
  outcome: SubjectParseOutcome,
  rawText: string,
  sourceType: SubjectSourceType,
) => {
  if (outcome.kind === 'single') {
    const subject = await saveSubject(userId, outcome.subject, rawText, sourceType)
    return reply.status(201).send({ subject })
  }
  return reply.status(200).send({
    isEmentario: true,
    entries: outcome.entries,
    selection_limit: getEmentarioSelectionLimit(plan, await countUserPlans(userId)),
  })
}

const sendPdfProcessingError = (request: FastifyRequest, reply: FastifyReply, error: PdfProcessingError) => {
  request.log.warn({ err: error, code: error.code }, 'Subject document could not be processed')
  const { status, ...body } = PDF_ERROR_RESPONSES[error.code]
  if (error.code === 'PDF_OCR_BUSY') reply.header('Retry-After', String(OCR_BUSY_RETRY_AFTER_SECONDS))
  return reply.status(status).send({ code: error.code, ...body })
}

export const subjectsRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.post('/upload', { preHandler: [fastify.authenticate] }, async (request, reply) => {
    const userId = getUserId(request)
    const data = await request.file()
    if (!data) return reply.status(400).send({ error: 'Nenhum arquivo enviado' })
    if (data.mimetype !== 'application/pdf') return reply.status(400).send({ error: 'Apenas PDF' })
    const buffer = await data.toBuffer()

    const plan = await getUserPlan(userId)
    const callResult = await checkAndIncrementApiCall(userId, plan)
    if (!callResult.allowed) return reply.status(402).send(callResult.limited)

    try {
      const outcome = await runWithApiCallRefund(userId, () => parseSubjectFromPdf(buffer))
      return await sendParseOutcome(reply, userId, plan, outcome, '', 'pdf')
    } catch (err) {
      if (err instanceof PdfProcessingError) return sendPdfProcessingError(request, reply, err)
      throw err
    }
  })

  fastify.post('/text', {
    preHandler: [fastify.authenticate],
    schema: { body: { type: 'object', required: ['text'], properties: { text: { type: 'string', minLength: 50, maxLength: MAX_SUBJECT_TEXT_CHARS } } } },
  }, async (request, reply) => {
    const userId = getUserId(request)
    const { text } = request.body as { text: string }

    const plan = await getUserPlan(userId)
    const callResult = await checkAndIncrementApiCall(userId, plan)
    if (!callResult.allowed) return reply.status(402).send(callResult.limited)

    try {
      const outcome = await runWithApiCallRefund(userId, () => parseSubjectFromText(text))
      return await sendParseOutcome(reply, userId, plan, outcome, text, 'text')
    } catch (err) {
      if (err instanceof PdfProcessingError) return sendPdfProcessingError(request, reply, err)
      throw err
    }
  })

  fastify.post('/ementario/complete', {
    preHandler: [fastify.authenticate],
    schema: {
      body: {
        type: 'object',
        required: ['source_type', 'entries'],
        properties: {
          source_type: { type: 'string', enum: ['pdf', 'text'] },
          entries: {
            type: 'array',
            minItems: 1,
            maxItems: MAX_EMENTARIO_SELECTION,
            items: {
              type: 'object',
              required: ['source_text'],
              properties: {
                source_text: { type: 'string', minLength: 50, maxLength: MAX_EMENTARIO_ENTRY_CHARS },
              },
            },
          },
        },
      },
    },
  }, async (request, reply) => {
    const userId = getUserId(request)
    const { source_type: sourceType, entries } = request.body as { source_type: SubjectSourceType; entries: Array<{ source_text: string }> }
    const sourceTexts = entries.map(entry => entry.source_text)
    const plan = await getUserPlan(userId)
    const plansCount = await countUserPlans(userId)
    // Cada disciplina vira um plano: a última escolhida ainda precisa caber no saldo.
    const limitResult = await checkPlansLimit(userId, plan, plansCount + entries.length - 1)
    if (!limitResult.allowed) return reply.status(402).send(limitResult.limited)

    // Uma chamada de IA por disciplina
    const callResult = await checkAndIncrementApiCall(userId, plan, entries.length)
    if (!callResult.allowed) return reply.status(402).send(callResult.limited)

    const parsedSubjects = await runWithApiCallRefund(
      userId,
      () => completeEmentarioEntries(sourceTexts),
      entries.length,
    )
    // Salva aqui o que a IA analisou: o cliente nunca devolve ementas para gravar.
    const subjects = await saveSubjects(
      userId,
      parsedSubjects.map((parsed, index) => ({ parsed, rawText: sourceTexts[index] })),
      sourceType,
    )
    return reply.status(201).send({ subjects })
  })

  fastify.get('/', { preHandler: [fastify.authenticate] }, async (request) => {
    const userId = getUserId(request)
    const { data, error } = await supabase.from('subjects')
      .select('id, name, code, workload_hours, credits, topics, created_at')
      .eq('user_id', userId).order('created_at', { ascending: false })
    if (error) throw error
    return { subjects: data }
  })

  fastify.get<{ Params: { id: string } }>('/:id', {
    preHandler: [fastify.authenticate],
    schema: { params: ID_PARAMS_SCHEMA },
  }, async (request, reply) => {
    const userId = getUserId(request)
    const { data, error } = await supabase.from('subjects').select('*')
      .eq('id', request.params.id).eq('user_id', userId).single()
    if (error || !data) return reply.status(404).send({ error: 'Ementa não encontrada' })
    return { subject: data }
  })

  fastify.patch<{ Params: { id: string }; Body: SubjectPatch }>('/:id', {
    preHandler: [fastify.authenticate],
    schema: { params: ID_PARAMS_SCHEMA, body: SUBJECT_PATCH_SCHEMA },
  }, async (request, reply) => {
    const userId = getUserId(request)
    const { data, error } = await supabase.from('subjects')
      .update(request.body).eq('id', request.params.id).eq('user_id', userId).select().single()
    if (error || !data) return reply.status(404).send({ error: 'Ementa não encontrada' })
    return { subject: data }
  })

  fastify.delete<{ Params: { id: string } }>('/:id', {
    preHandler: [fastify.authenticate],
    schema: { params: ID_PARAMS_SCHEMA },
  }, async (request, reply) => {
    const userId = getUserId(request)
    const { error } = await supabase.from('subjects').delete().eq('id', request.params.id).eq('user_id', userId)
    if (error) throw error
    return reply.status(204).send()
  })
}
