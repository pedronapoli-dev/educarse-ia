import { describe, it, expect } from 'vitest'
import { extractEmentaStructure } from '../ementaStructureExtractor'
import { hasRepeatedSubjectHeaders, splitEmentario } from '../ementario-splitter'

// O parser roda no event loop: um texto que o trava trava a API para todos os usuários.
// Com custo linear cada caso leva poucos ms; com custo quadrático, segundos.
const HOSTILE_LENGTH = 30_000
const MAX_PARSE_MS = 500

const HOSTILE_INPUTS: Array<[description: string, text: string]> = [
  ['quebras de linha', `x${'\n'.repeat(HOSTILE_LENGTH)}x`],
  ['quebras de linha do Windows', `x${'\r\n'.repeat(HOSTILE_LENGTH / 2)}x`],
  ['dígitos', `x ${'1'.repeat(HOSTILE_LENGTH)} x`],
  ...[
    'ementa', 'descrição da disciplina', 'objetivos', 'conteúdo', 'conteúdo programático', 'programa', 'tópicos',
    'unidades', 'bibliografia', 'referências', 'leitura', 'pré-requisitos', 'requisitos', 'co-requisitos',
    'metodologia', 'métodos', 'avaliação', 'créditos', 'créditos:', 'carga horária', 'horas', 'horas aula',
    'curso', 'graduação em', 'universidade', 'disciplina', 'componente curricular',
  ].map((label): [string, string] => [`espaços após "${label}"`, `${label}${' '.repeat(HOSTILE_LENGTH)}!`]),
]

const measureMs = (run: () => unknown): number => {
  const startedAt = performance.now()
  run()
  return performance.now() - startedAt
}

describe.each(HOSTILE_INPUTS)('custo do parsing com muitos(as) %s', (_description, text) => {
  it('extractEmentaStructure não trava', () => {
    expect(measureMs(() => extractEmentaStructure(text))).toBeLessThan(MAX_PARSE_MS)
  })

  it('splitEmentario não trava', () => {
    const ementario = `DISCIPLINA: Cálculo I\n${text}\nDISCIPLINA: Física I\n${text}`
    expect(measureMs(() => splitEmentario(ementario))).toBeLessThan(MAX_PARSE_MS)
  })

  it('hasRepeatedSubjectHeaders não trava', () => {
    expect(measureMs(() => hasRepeatedSubjectHeaders(text))).toBeLessThan(MAX_PARSE_MS)
  })
})
