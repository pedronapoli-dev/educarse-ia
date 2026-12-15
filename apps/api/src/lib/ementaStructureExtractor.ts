// ============================================================
// ementaStructureExtractor.ts
//
// Parser determinístico de ementas universitárias brasileiras.
// Usa regex + heurísticas para extrair campos estruturais sem IA.
//
// Princípio: regras fazem o trabalho mecânico (código, carga, tópicos
// listados, referências), IA faz apenas o semântico (ZDP, dificuldade,
// dependências entre tópicos).
//
// Saída: PartialParsedSubject com _confidence por campo e _rawSections
// para a IA completar os gaps.
// ============================================================

import type { PartialParsedSubject, ExtractionConfidence } from '@educarseia/types'

type ConfidenceMap = Partial<Record<string, ExtractionConfidence>>

// ─── Section header patterns ──────────────────────────────────────────────────
// Detectam os cabeçalhos de seção típicos de ementas brasileiras (MEC)
//
// O texto vem do usuário e estas regex rodam no event loop, então o custo precisa
// ser linear. Duas regras valem para todas as regex deste arquivo:
//   - nunca deixar dois `\s*` vizinhos: `\s*:?\s*` vira `(?:\s*:)?\s*`;
//   - não começar por repetição livre: `(\d+)` vira `(?<!\d)(\d+)`.
// Os cabeçalhos são testados em linhas já sem espaços nas pontas.

const SECTION_HEADERS: Array<{ key: string; re: RegExp }> = [
  { key: 'description',   re: /^(ementa|descrição\s*da\s*disciplina)(?:\s*:)?$/i },
  { key: 'objectives',    re: /^objetivos?(?:\s*(?:geral|gerais|específicos?))?(?:\s*:)?$/i },
  { key: 'topics',        re: /^(conteúdo\s*programático|programa(?:\s*da\s*disciplina)?|conteúdo|tópicos?(?:\s*abordados?)?|unidades?(?:\s*(?:curriculares?|temáticas?))?)(?:\s*:)?$/i },
  { key: 'bibliography',  re: /^(bibliografia(?:\s*(?:básica|complementar))?|referências?(?:\s*(?:bibliográficas?|básicas?|complementares?))?|leitura(?:\s*(?:básica|complementar))?)(?:\s*:)?$/i },
  { key: 'prerequisites', re: /^(pré[- ]?requisitos?(?:\s*\(s\))?(?:\s*código\s*\(s\)|\s*para\s*esta\s*disciplina)?|requisitos?(?:\s*(?:prévios?|necessários?))?)(?:\s*:)?$/i },
  { key: 'relatedSubjects', re: /^(có[- ]?requisitos?(?:\s*\(s\))?|pré[- ]?requisitos?\s*para)(?:\s*:)?$/i },
  { key: 'methodology',   re: /^(metodologia|métodos?(?:\s*de\s*ensino)?|procedimentos?|abordagem\s*procedimentos\s*metodológicos)(?:\s*:)?$/i },
  { key: 'evaluation',    re: /^(avaliação|critérios?\s*de\s*avaliação|forma\s*de\s*avaliação)(?:\s*:)?$/i },
]

// ─── Field-level regex patterns ───────────────────────────────────────────────

// Código de disciplina — 2-5 letras + 3-6 dígitos, com hífen opcional (MAT101, JOG-406)
const CODE_RE = /\b([A-Z]{2,5}-?\d{3,6})\b/g
const CODE_LINE_RE = /^[A-Z]{2,5}-?\d{3,6}$/
const BROKEN_CODE_RE = /\b([A-Z]{2,5})-[ \t]*\r?\n[ \t]*(\d{3,6})\b/g

// Códigos com hífen aparecem em tabelas de pré-requisito de uma única disciplina,
// então não servem como sinal de ementário.
const UNHYPHENATED_CODE_RE = /\b([A-Z]{2,5}\d{3,6})\b/g
// `^` casa no início de cada linha, então o recuo não pode atravessar quebras de linha.
export const EMENTA_HEADER_RE = /^[^\S\n\r\u2028\u2029]*ementa(?:\s*:)?\s*$/gim

// Créditos — "4 créditos", "Créditos: 4", "4 cr", "04 cr."
// "CRÉDITOS 8 tempos" é carga semanal em célula vizinha, não número de créditos.
const CREDITS_RE = /(?:créditos?(?:\s*:)?\s*(\d+)(?!\d|\s*tempos)|(?<!\d)(\d+)\s*créditos?|(?<!\d)(\d+)\s*cr\.?\b)/i

// Carga horária — "60h", "60 horas", "Carga Horária: 60", "Horas Aula: 60"
const WORKLOAD_RE = /(?:carga\s*horária(?:\s*:)?\s*(\d+)|horas?(?:\s*(?:aula|totais?|semanais?))?(?:\s*:)?\s*(\d+)|(?<!\d)(\d+)\s*h(?:oras?)?\b(?!\s*de))/i

// Prefixos de nome de disciplina
// Em formulários, "DISCIPLINA CÓDIGO" é a linha de rótulos e o nome vem na linha seguinte.
// O OCR pode perder o acento de "CÓDIGO" ou ler a borda da tabela como "|".
const NAME_LABEL_RE = /(?:disciplina(?:[\s|]+c[óo]digo(?:\s*\(s\))?(?=\s*[\n\r]))?|componente\s*curricular|nome\s*da\s*disciplina|matéria)(?:\s*:)?\s*([^\n\r]{5,100})/i
const FORM_PLACEHOLDER_RE = /\(preenchimento[^)]*\)/gi

// Curso
const COURSE_RE = /(?:curso(?:\s*\(s\)\s*em\s+que\s+é\s+oferecida)?|graduação|bacharelado|licenciatura|tecnologia\s*em)(?:\s*(?:em|de))?(?:\s*:)?\s*([^\n\r,;]{5,80})/i

// Instituição
const UNIV_RE = /\b(universidade\s+(?:federal|estadual|municipal|privada)?\s*[\wÀ-ú\s]{3,40}|instituto\s+federal[^\n\r]{0,50}|faculdade\s+[\wÀ-ú\s]{3,40}|centro\s+universitário[^\n\r]{0,40})/i

// Item de lista — numerado, romano, ou com bullet
const LIST_ITEM_RE = /^\s*(?:(\d+|[IVXivx]+)[\.\-\)]\s+|[•·\*\-]\s+)(.{4,})/

// Referência bibliográfica — número + inicial maiúscula (padrão ABNT)
const REF_START_RE = /^\s*\d+[\.\-\)]\s+[A-ZÁÉÍÓÚÂÊÎÔÛÃÕÇ]/

// Entrada ABNT sem numeração — "SOBRENOME, Nome. Título..."
const ABNT_AUTHOR_START_RE = /^\s*[A-ZÁÉÍÓÚÂÊÎÔÛÃÕÇ]{2,}(?:[ '-][A-ZÁÉÍÓÚÂÊÎÔÛÃÕÇ]{2,})*,\s/

// Sem \b: em JS, "á" não é caractere de palavra e a fronteira nunca casaria.
const NO_PREREQUISITE_RE = /^não\s+há(?=$|[\s.,;(])/i

// ─── Helpers ──────────────────────────────────────────────────────────────────

const clean = (s: string): string => s.replace(/\s+/g, ' ').trim()
const splitLines = (s: string): string[] => s.split(/\r?\n/)

// ─── Field extractors ─────────────────────────────────────────────────────────

function extractCode(text: string): { value: string | undefined; confidence: ExtractionConfidence } {
  // Prioriza header (primeiros 600 chars) — código costuma aparecer no topo
  const headerMatches = [...text.slice(0, 600).matchAll(CODE_RE)].map(m => m[1])
  if (headerMatches.length > 0) return { value: headerMatches[0], confidence: 'high' }

  const allMatches = [...text.matchAll(CODE_RE)].map(m => m[1])
  if (allMatches.length > 0) return { value: allMatches[0], confidence: 'medium' }
  return { value: undefined, confidence: 'missing' }
}

function extractCredits(text: string): { value: number | undefined; confidence: ExtractionConfidence } {
  const m = text.match(CREDITS_RE)
  if (!m) return { value: undefined, confidence: 'missing' }
  const raw = m[1] ?? m[2] ?? m[3]
  const val = parseInt(raw ?? '', 10)
  // Sanity: créditos universitários raramente passam de 16
  if (isNaN(val) || val < 1 || val > 20) return { value: undefined, confidence: 'low' }
  return { value: val, confidence: 'high' }
}

function extractWorkload(text: string): { value: number | undefined; confidence: ExtractionConfidence } {
  const m = text.match(WORKLOAD_RE)
  if (!m) return { value: undefined, confidence: 'missing' }
  const raw = m[1] ?? m[2] ?? m[3]
  const val = parseInt(raw ?? '', 10)
  // Sanity: carga horária de 15h a 480h é razoável
  if (isNaN(val) || val < 15 || val > 480) return { value: undefined, confidence: 'low' }
  return { value: val, confidence: 'high' }
}

function extractUniversity(headerText: string): { value: string | undefined; confidence: ExtractionConfidence } {
  const m = headerText.match(UNIV_RE)
  if (!m) return { value: undefined, confidence: 'missing' }
  return { value: clean(m[1]), confidence: 'medium' }
}

function extractCourse(headerText: string): { value: string | undefined; confidence: ExtractionConfidence } {
  const m = headerText.match(COURSE_RE)
  if (!m) return { value: undefined, confidence: 'missing' }
  return { value: clean(m[1]), confidence: 'medium' }
}

function extractName(text: string): { value: string | undefined; confidence: ExtractionConfidence } {
  // 1. Rótulo explícito
  const labeled = text.slice(0, 1200).match(NAME_LABEL_RE)
  if (labeled) return { value: clean(labeled[1].replace(FORM_PLACEHOLDER_RE, '')), confidence: 'high' }

  // 2. Primeira linha não-vazia que não seja código, instituição ou número
  const candidates = splitLines(text.slice(0, 600))
    .map(clean)
    .filter(l => l.length >= 5 && l.length <= 120)

  for (const line of candidates) {
    if (CODE_LINE_RE.test(line)) continue                               // É um código
    if (/universidade|instituto|faculdade|centro/i.test(line)) continue  // É instituição
    if (/^\d/.test(line)) continue                                        // Começa com número
    if (/^\s*(?:ementa|conteúdo|bibliografia)/i.test(line)) continue     // É cabeçalho de seção
    // Linha com palavras (candidata a nome da disciplina)
    if (/\w{4,}/.test(line)) return { value: line, confidence: 'medium' }
  }

  return { value: undefined, confidence: 'missing' }
}

/**
 * Extrai itens de lista de um bloco de texto.
 * Suporta: numerados (1., 1-, 1)), romanos (I., II.), bullets (•, -, *)
 * e referências bibliográficas (ABNT-style).
 */
function extractListItems(sectionText: string, isReference = false): string[] {
  const result: string[] = []
  let current = ''

  // Se a seção não tiver nenhum marcador de lista, cada linha é um item distinto
  const hasMarkers = LIST_ITEM_RE.test(sectionText) || REF_START_RE.test(sectionText)

  for (const line of splitLines(sectionText)) {
    const trimmed = line.trim()

    // Linha vazia: flush do item atual
    if (!trimmed) {
      if (current) { result.push(clean(current)); current = '' }
      continue
    }

    if (isReference) {
      if (REF_START_RE.test(line) || ABNT_AUTHOR_START_RE.test(line)) {
        if (current) result.push(clean(current))
        current = trimmed.replace(/^\d+[\.\-\)]\s*/, '')
      } else if (current) {
        current += ' ' + trimmed
      }
    } else if (!hasMarkers) {
      // Seção sem marcadores: cada linha com conteúdo é um item próprio
      if (trimmed.length >= 4 && !CODE_LINE_RE.test(trimmed)) {
        result.push(clean(trimmed))
      }
    } else {
      const m = LIST_ITEM_RE.exec(line)
      if (m) {
        if (current) result.push(clean(current))
        current = (m[2] ?? '').trim()
      } else if (current && trimmed.length > 0) {
        // Continuação de item (linha quebrada)
        current += ' ' + trimmed
      } else if (!current && trimmed.length > 4 && !CODE_LINE_RE.test(trimmed)) {
        current = trimmed
      }
    }
  }
  if (current) result.push(clean(current))

  return result.filter(i => i.length >= 3 && i.length <= 300)
}

// ─── Section splitter ─────────────────────────────────────────────────────────

function splitIntoSections(text: string): Record<string, string> {
  const sections: Record<string, string> = { _header: '' }
  let currentKey = '_header'
  const buffer: string[] = []

  const flush = (): void => {
    // Acumula: uma chave pode repetir (bibliografia básica + complementar).
    const sectionText = buffer.join('\n')
    sections[currentKey] = sections[currentKey] ? `${sections[currentKey]}\n${sectionText}` : sectionText
    buffer.length = 0
  }

  for (const line of splitLines(text)) {
    const trimmed = line.trim()
    let matched = false

    for (const { key, re } of SECTION_HEADERS) {
      if (re.test(trimmed)) {
        flush()
        currentKey = key
        matched = true
        break
      }
    }
    if (!matched) buffer.push(line)
  }
  flush()

  return sections
}

// ─── Ementário detection (múltiplas disciplinas) ──────────────────────────────

function detectMultipleSubjects(text: string): boolean {
  const codes = [...text.matchAll(UNHYPHENATED_CODE_RE)]
  // 3+ códigos distintos → provável ementário
  const distinct = new Set(codes.map(m => m[1]))
  if (distinct.size >= 3) return true
  // Cada disciplina de um ementário tem o próprio cabeçalho "EMENTA"
  if ((text.match(EMENTA_HEADER_RE) ?? []).length >= 2) return true
  // Múltiplas ocorrências de "Conteúdo Programático" → múltiplas ementas
  const topicsHeaders = (text.match(/conteúdo\s*programático/gi) ?? []).length
  return topicsHeaders >= 2
}

// ─── Main function ────────────────────────────────────────────────────────────

export interface ExtractionResult {
  partial: PartialParsedSubject
  /** true quando o documento provavelmente é um ementário (N disciplinas) */
  likelyMultiple: boolean
}

/**
 * Extrai estrutura de uma ementa universitária brasileira de forma determinística.
 * Retorna campos com alta confiança preenchidos e seções brutas para completude pela IA.
 *
 * @example
 * const { partial, likelyMultiple } = extractEmentaStructure(rawText)
 * // partial._confidence['topics'] === 'high' → Claude não precisa re-extrair tópicos
 * // partial._confidence['name'] === 'missing' → Claude deve inferir do texto
 */
export function extractEmentaStructure(sourceText: string): ExtractionResult {
  // Células estreitas de tabela quebram o código em duas linhas ("ACE-" / "701").
  const text = sourceText.replace(BROKEN_CODE_RE, '$1-$2')
  const sections = splitIntoSections(text)
  const confidence: ConfidenceMap = {}

  // Campos escalares
  const codeR     = extractCode(text)
  const creditsR  = extractCredits(text)
  const workloadR = extractWorkload(text)
  const univR     = extractUniversity(sections._header ?? text.slice(0, 800))
  const courseR   = extractCourse(sections._header ?? text.slice(0, 800))
  const nameR     = extractName(text)

  confidence.code           = codeR.confidence
  confidence.credits        = creditsR.confidence
  confidence.workload_hours = workloadR.confidence
  confidence.university     = univR.confidence
  confidence.course         = courseR.confidence
  confidence.name           = nameR.confidence

  // Tópicos
  const topics    = sections.topics ? extractListItems(sections.topics) : []
  confidence.topics = topics.length >= 2 ? 'high' : topics.length === 1 ? 'medium' : 'missing'

  // Bibliografia
  const bibliography = sections.bibliography ? extractListItems(sections.bibliography, true) : []
  confidence.bibliography = bibliography.length >= 2 ? 'high' : bibliography.length === 1 ? 'medium' : 'missing'

  // Pré-requisitos (simples — lista curta)
  const prerequisites = sections.prerequisites
    ? splitLines(sections.prerequisites)
        .map(clean)
        .filter(l => l.length >= 3 && l.length <= 120 && !NO_PREREQUISITE_RE.test(l))
    : []
  confidence.prerequisites = prerequisites.length > 0 ? 'high' : 'missing'

  // Descrição / ementa descritiva
  const descRaw   = sections.description ?? ''
  const description = clean(descRaw.replace(/\n+/g, ' '))
  confidence.description = description.length >= 30 ? 'high' : description.length >= 10 ? 'medium' : 'missing'

  // Compõe o PartialParsedSubject — omite campos undefined (mais limpo para JSON)
  const partial: PartialParsedSubject = {
    ...(nameR.value                    && { name:           nameR.value }),
    ...(codeR.value                    && { code:           codeR.value }),
    ...(courseR.value                  && { course:         courseR.value }),
    ...(univR.value                    && { university:     univR.value }),
    ...(creditsR.value !== undefined   && { credits:        creditsR.value }),
    ...(workloadR.value !== undefined  && { workload_hours: workloadR.value }),
    ...(description.length >= 30       && { description }),
    ...(topics.length > 0              && { topics }),
    ...(bibliography.length > 0        && { bibliography }),
    ...(prerequisites.length > 0       && { prerequisites }),
    _confidence:  confidence,
    _rawSections: sections,
  }

  return {
    partial,
    likelyMultiple: detectMultipleSubjects(text),
  }
}
