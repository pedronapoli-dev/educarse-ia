import {
  LEARNING_FORMATS,
  MAX_FREE_TEXT_CHARS,
  MAX_LABEL_CHARS,
  MAX_PREVIOUS_BLOCKS,
  MAX_TOPICS_PER_REQUEST,
} from '@educarseia/types'

// Fragmentos de JSON Schema para corpos de requisição que chegam a um prompt.
// Toda string e todo array do cliente tem teto: o body limit de 1 MB não basta.

/** Rótulo de uma linha (tópico, curso, bloqueio). */
export const LABEL_SCHEMA = { type: 'string', maxLength: MAX_LABEL_CHARS }

/** Rótulo obrigatório e não vazio (tópico dos exercícios, disciplina, tópico travado). */
export const REQUIRED_LABEL_SCHEMA = { type: 'string', minLength: 1, maxLength: MAX_LABEL_CHARS }

/** Texto livre do aluno. */
export const FREE_TEXT_SCHEMA = { type: 'string', maxLength: MAX_FREE_TEXT_CHARS }

export const TOPIC_LIST_SCHEMA = { type: 'array', maxItems: MAX_TOPICS_PER_REQUEST, items: LABEL_SCHEMA }

export const LEARNING_FORMATS_SCHEMA = {
  type: 'array',
  uniqueItems: true,
  maxItems: LEARNING_FORMATS.length,
  items: { type: 'string', enum: [...LEARNING_FORMATS] },
}

export const PREVIOUS_BLOCKS_SCHEMA = { type: 'array', maxItems: MAX_PREVIOUS_BLOCKS, items: LABEL_SCHEMA }

/** Horas numa semana: o máximo físico. */
export const WEEKLY_HOURS_SCHEMA = { type: 'number', minimum: 0, maximum: 168 }

export const UUID_SCHEMA = { type: 'string', format: 'uuid' }

/** Params de rotas `/:id`: id que não é UUID vira 400, não erro do Postgres. */
export const ID_PARAMS_SCHEMA = { type: 'object', required: ['id'], properties: { id: UUID_SCHEMA } }
