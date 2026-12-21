/**
 * Regras de qualidade dos exercícios aplicadas em código (sem IA): posição da resposta
 * correta embaralhada de forma equilibrada no lote e questões com pistas óbvias.
 */

import { describe, it, expect } from 'vitest'
import { balanceCorrectPositions, findGiveaways } from '../exercise-quality'
import type { GeneratedExercise } from '../ai-output'

const multipleChoice = (id: string, correctText = `certa ${id}`, optionCount = 4): GeneratedExercise => {
  const texts = [correctText, `erro 1 ${id}`, `erro 2 ${id}`, `erro 3 ${id}`].slice(0, optionCount)
  return {
    question: `Pergunta ${id}`,
    options: texts.map((text, position) => ({ key: (['a', 'b', 'c', 'd'] as const)[position], text })),
    answer: 'a', explanation: 'x', type: 'conceitual', scaffolded_hint: null,
  }
}

const correctText = (exercise: GeneratedExercise) => exercise.options.find(option => option.key === exercise.answer)?.text
const correctPosition = (exercise: GeneratedExercise) => exercise.options.findIndex(option => option.key === exercise.answer)

describe('balanceCorrectPositions', () => {
  it.each([2, 3, 4])('lote de %i questões de 4 alternativas nunca repete a posição da correta', (batchSize) => {
    for (let trial = 0; trial < 50; trial++) {
      const batch = Array.from({ length: batchSize }, (_, index) => multipleChoice(String(index)))
      const positions = balanceCorrectPositions(batch, Math.random).map(correctPosition)
      expect(new Set(positions).size).toBe(batchSize)
    }
  })

  it('lote de 5 usa as 4 posições (só uma se repete)', () => {
    const batch = Array.from({ length: 5 }, (_, index) => multipleChoice(String(index)))
    const positions = balanceCorrectPositions(batch, Math.random).map(correctPosition)
    expect(new Set(positions).size).toBe(4)
  })

  it('a alternativa correta continua sendo a mesma e as letras ficam a-d em ordem', () => {
    const batch = Array.from({ length: 4 }, (_, index) => multipleChoice(String(index)))
    balanceCorrectPositions(batch, Math.random).forEach((exercise, index) => {
      expect(correctText(exercise)).toBe(`certa ${index}`)
      expect(exercise.options.map(option => option.key)).toEqual(['a', 'b', 'c', 'd'])
      expect(exercise.options.map(option => option.text).sort()).toEqual(batch[index].options.map(option => option.text).sort())
    })
  })

  it('a posição da correta varia entre execuções (não é sempre a mesma)', () => {
    const seen = new Set<number>()
    for (let trial = 0; trial < 60; trial++)
      seen.add(correctPosition(balanceCorrectPositions([multipleChoice('x')], Math.random)[0]))
    expect(seen.size).toBeGreaterThan(1)
  })

  it('não muda a entrada', () => {
    const batch = [multipleChoice('0'), multipleChoice('1')]
    const snapshot = JSON.stringify(batch)
    balanceCorrectPositions(batch, Math.random)
    expect(JSON.stringify(batch)).toBe(snapshot)
  })

  it.each([0, 0.999999999, 0.5])('funciona nos extremos do gerador aleatório (%s)', (value) => {
    const [result] = balanceCorrectPositions([multipleChoice('0')], () => value)
    expect(result.options).toHaveLength(4)
    expect(correctText(result)).toBe('certa 0')
  })

  it('questões de 2 e 3 alternativas ficam dentro do intervalo', () => {
    for (const optionCount of [2, 3]) {
      for (let trial = 0; trial < 30; trial++) {
        const batch = Array.from({ length: 5 }, (_, index) => multipleChoice(String(index), undefined, optionCount))
        for (const exercise of balanceCorrectPositions(batch, Math.random)) {
          expect(exercise.options).toHaveLength(optionCount)
          expect(correctPosition(exercise)).toBeGreaterThanOrEqual(0)
          expect(correctPosition(exercise)).toBeLessThan(optionCount)
          expect(correctText(exercise)).toMatch(/^certa/)
        }
      }
    }
  })

  it('deixa a questão metacognitiva (sem alternativas) intacta e fora da contagem de posições', () => {
    const open: GeneratedExercise = { question: 'O que ficou confuso?', options: [], answer: '', explanation: '', type: 'metacognitiva', scaffolded_hint: null }
    const batch = [multipleChoice('0'), open, multipleChoice('1')]
    const result = balanceCorrectPositions(batch, Math.random)
    expect(result[1]).toEqual(open)
    expect(new Set([correctPosition(result[0]), correctPosition(result[2])]).size).toBe(2)
  })

  it('lote vazio devolve lote vazio', () => {
    expect(balanceCorrectPositions([], Math.random)).toEqual([])
  })
})

describe('findGiveaways', () => {
  const withTexts = (texts: string[], answerIndex = 0): GeneratedExercise => ({
    ...multipleChoice('g'),
    options: texts.map((text, position) => ({ key: (['a', 'b', 'c', 'd'] as const)[position], text })),
    answer: (['a', 'b', 'c', 'd'] as const)[answerIndex],
  })

  it('aprova alternativas de tamanho parecido', () => {
    expect(findGiveaways(withTexts(['Aumenta o custo de troca', 'Reduz o acoplamento entre módulos', 'Elimina a necessidade de testes', 'Torna o código mais lento']))).toEqual([])
  })

  it('reprova quando a correta é muito mais longa que todas as erradas', () => {
    const exercise = withTexts([
      'Padrão que separa a construção de um objeto complexo de sua representação, permitindo criar diferentes representações pelo mesmo processo',
      'Singleton', 'Observer', 'Facade',
    ])
    expect(findGiveaways(exercise)).toContain('correct-option-much-longer')
  })

  it('não reprova a correta curta quando as erradas são longas', () => {
    const exercise = withTexts(['Cria objetos', 'Gerencia o ciclo de vida das conexões do pool inteiro', 'Mantém um registro global de todos os serviços', 'Converte interfaces incompatíveis entre componentes'])
    expect(findGiveaways(exercise)).toEqual([])
  })

  it('reprova alternativas repetidas (ignorando caixa, espaços e pontuação)', () => {
    const exercise = withTexts(['Singleton.', ' singleton ', 'Observer', 'Facade'])
    expect(findGiveaways(exercise)).toContain('duplicate-options')
  })

  it('questão aberta (metacognitiva) nunca é reprovada por tamanho', () => {
    const open: GeneratedExercise = { question: 'q', options: [], answer: '', explanation: '', type: 'metacognitiva', scaffolded_hint: null }
    expect(findGiveaways(open)).toEqual([])
  })

  it('com 2 alternativas só compara a correta com a errada', () => {
    expect(findGiveaways(withTexts(['Sim, porque a derivada mede a variação instantânea da função naquele ponto específico', 'Não'])))
      .toContain('correct-option-much-longer')
  })
})

describe('findGiveaways: all-of-the-above (Haladyna et al., 2002)', () => {
  const withTexts = (texts: string[]): GeneratedExercise => ({
    ...multipleChoice('h'),
    options: texts.map((text, position) => ({ key: (['a', 'b', 'c', 'd'] as const)[position], text })),
    answer: 'a',
  })

  it.each(['Todas as anteriores', 'todas as alternativas estão corretas', 'Todas acima'])('reprova "%s"', (text) => {
    expect(findGiveaways(withTexts(['Reduz o acoplamento', 'Aumenta o custo', 'Elimina testes', text]))).toContain('all-of-the-above')
  })

  it('não bloqueia "nenhuma das anteriores" (a fonte só pede cuidado)', () => {
    expect(findGiveaways(withTexts(['Reduz o acoplamento', 'Aumenta o custo', 'Elimina testes', 'Nenhuma das anteriores']))).toEqual([])
  })

  it('não confunde "todas" em frase comum', () => {
    expect(findGiveaways(withTexts(['Valida todas as entradas', 'Aumenta o custo', 'Elimina os testes', 'Torna o código lento']))).toEqual([])
  })
})
