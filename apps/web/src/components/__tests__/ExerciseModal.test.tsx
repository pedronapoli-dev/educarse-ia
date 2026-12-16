import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Exercise, ScheduleDay } from '@/types'

const { mockListByPlan, mockGenerate, mockAnswer } = vi.hoisted(() => ({
  mockListByPlan: vi.fn(),
  mockGenerate: vi.fn(),
  mockAnswer: vi.fn(),
}))

vi.mock('@/lib/api', () => ({
  exercisesApi: { listByPlan: mockListByPlan, generate: mockGenerate, answer: mockAnswer },
  ApiLimitError: class ApiLimitError extends Error {},
}))

vi.mock('@/components/BloomBadge', () => ({ BloomBadge: () => null }))
vi.mock('@/components/LimitReachedBlock', () => ({ LimitReachedBlock: () => null }))

import { ExerciseModal } from '../ExerciseModal'

const DAY: ScheduleDay = {
  day: 1, topic: 'Limites laterais', duration_minutes: 45, type: 'teoria', priority: 'alta', completed: false,
}

const EXERCISE: Exercise = {
  id: 'exercise-1',
  plan_id: 'plan-1',
  user_id: 'user-1',
  topic: 'Limites laterais',
  question: 'Quanto vale o limite de 1/x quando x tende a 0 pela direita?',
  options: [
    { key: 'a', text: 'Zero' },
    { key: 'b', text: 'Mais infinito' },
  ],
  answer: 'b',
  explanation: 'Os valores crescem sem limite.',
  type: 'conceitual',
  user_answer: null,
  created_at: '2026-01-01T00:00:00Z',
}

const renderModal = async () => {
  render(<ExerciseModal planId="plan-1" subjectName="Cálculo I" day={DAY} onClose={vi.fn()} />)
  return screen.findByRole('button', { name: /Mais infinito/ })
}

beforeEach(() => {
  vi.clearAllMocks()
  mockListByPlan.mockResolvedValue({ exercises: [EXERCISE] })
})

describe('ExerciseModal — resposta', () => {
  it('mostra a explicação depois que a resposta foi salva', async () => {
    mockAnswer.mockResolvedValueOnce({ correct: true, answer: 'b', explanation: EXERCISE.explanation })
    const option = await renderModal()

    await userEvent.click(option)

    expect(mockAnswer).toHaveBeenCalledWith('exercise-1', 'b')
    expect(await screen.findByText(EXERCISE.explanation)).toBeInTheDocument()
  })

  it('avisa quando a resposta não foi salva e deixa tentar de novo', async () => {
    mockAnswer.mockRejectedValueOnce(new Error('Erro interno'))
    const option = await renderModal()

    await userEvent.click(option)

    expect(await screen.findByRole('alert')).toHaveTextContent('Não foi possível salvar sua resposta. Tente novamente.')
    expect(screen.queryByText(EXERCISE.explanation)).not.toBeInTheDocument()
    expect(option).toBeEnabled()

    mockAnswer.mockResolvedValueOnce({ correct: true, answer: 'b', explanation: EXERCISE.explanation })
    await userEvent.click(option)

    expect(await screen.findByText(EXERCISE.explanation)).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})
