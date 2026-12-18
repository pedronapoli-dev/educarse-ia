import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ExerciseAnswerResult, ScheduleDay, StudentExercise } from '@/types'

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

const EXERCISE: StudentExercise = {
  id: 'exercise-1',
  plan_id: 'plan-1',
  user_id: 'user-1',
  topic: 'Limites laterais',
  question: 'Quanto vale o limite de 1/x quando x tende a 0 pela direita?',
  options: [
    { key: 'a', text: 'Zero' },
    { key: 'b', text: 'Mais infinito' },
  ],
  type: 'conceitual',
  user_answer: null,
  answered_at: null,
  created_at: '2026-01-01T00:00:00Z',
}

const EXPLANATION = 'Os valores crescem sem limite.'
const CORRECT_RESULT: ExerciseAnswerResult = { user_answer: 'b', correct: true, answer: 'b', explanation: EXPLANATION }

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
    mockAnswer.mockResolvedValueOnce(CORRECT_RESULT)
    const option = await renderModal()

    await userEvent.click(option)

    expect(mockAnswer).toHaveBeenCalledWith('exercise-1', 'b')
    expect(await screen.findByText(EXPLANATION)).toBeInTheDocument()
  })

  it('avisa quando a resposta não foi salva e deixa tentar de novo', async () => {
    mockAnswer.mockRejectedValueOnce(new Error('Erro interno'))
    const option = await renderModal()

    await userEvent.click(option)

    expect(await screen.findByRole('alert')).toHaveTextContent('Não foi possível salvar sua resposta. Tente novamente.')
    expect(screen.queryByText(EXPLANATION)).not.toBeInTheDocument()
    expect(option).toBeEnabled()

    mockAnswer.mockResolvedValueOnce(CORRECT_RESULT)
    await userEvent.click(option)

    expect(await screen.findByText(EXPLANATION)).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('marca a alternativa certa e a escolhida a partir da resposta da API', async () => {
    mockAnswer.mockResolvedValueOnce({ user_answer: 'a', correct: false, answer: 'b', explanation: EXPLANATION })
    await renderModal()

    await userEvent.click(screen.getByRole('button', { name: /Zero/ }))

    expect(await screen.findByText(EXPLANATION)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Zero/ })).toHaveClass('bg-danger-soft')
    expect(screen.getByRole('button', { name: /Mais infinito/ })).toHaveClass('bg-success-soft')
  })

  it('mostra o gabarito de um exercício já respondido sem chamar a API', async () => {
    mockListByPlan.mockResolvedValueOnce({ exercises: [{
      ...EXERCISE, user_answer: 'b', answered_at: '2026-01-02T00:00:00Z', answer: 'b', explanation: EXPLANATION,
    }] })
    const option = await renderModal()

    expect(screen.getByText(EXPLANATION)).toBeInTheDocument()
    expect(option).toBeDisabled()
    expect(mockAnswer).not.toHaveBeenCalled()
  })
})
