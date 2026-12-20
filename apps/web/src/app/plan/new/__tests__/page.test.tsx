/**
 * Ementário flow of /plan/new: one AI-parsed subject per chosen entry, then one plan per subject.
 * Every call costs AI quota, so a retry or a changed selection must not repeat work already done.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { EmentarioEntry, Subject } from '@/types'

const { mockUploadPdf, mockCompleteEmentario, mockGenerate, mockPush } = vi.hoisted(() => ({
  mockUploadPdf:         vi.fn(),
  mockCompleteEmentario: vi.fn(),
  mockGenerate:          vi.fn(),
  mockPush:              vi.fn(),
}))

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mockPush }) }))

vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  subjectsApi: { uploadPdf: mockUploadPdf, completeEmentario: mockCompleteEmentario },
  plansApi:    { generate: mockGenerate },
}))

import { ApiError } from '@/lib/api'
import NewPlanPage from '../page'

const entry = (index: number, name: string): EmentarioEntry => ({
  index, name, code: null, workload_hours: null, source_text: `${name} — ementa `.padEnd(80, 'x'),
})

const ENTRIES = [entry(0, 'Cálculo I'), entry(1, 'Física I'), entry(2, 'Química Geral')]

const subjectFor = ({ index, name }: EmentarioEntry): Subject => ({ id: `subject-${index}`, name } as Subject)

const completeWithSubjectsFor = () =>
  mockCompleteEmentario.mockImplementation(async (entries: EmentarioEntry[]) => ({ subjects: entries.map(subjectFor) }))

const user = userEvent.setup()

const uploadEmentario = async () => {
  mockUploadPdf.mockResolvedValueOnce({ isEmentario: true, entries: ENTRIES, selection_limit: 5 })
  const { container } = render(<NewPlanPage />)
  const input = container.querySelector('input[type="file"]') as HTMLInputElement
  await user.upload(input, new File(['%PDF-1.4'], 'ementario.pdf', { type: 'application/pdf' }))
  await screen.findByRole('button', { name: /Cálculo I/ })
}

const toggle = (name: string) => user.click(screen.getByRole('button', { name: new RegExp(`^${name}`), pressed: undefined }))

const continueFromSelection = async () => {
  await user.click(screen.getByRole('button', { name: /^Continuar \(/ }))
  await screen.findByText(/Este perfil será aplicado/)
}

const goToConfigure = async () => {
  await user.click(screen.getByRole('button', { name: /^Continuar$/ }))
}

const generateAll = () => user.click(screen.getByRole('button', { name: /Gerar .* com IA/ }))

const generatedSubjectIds = () => mockGenerate.mock.calls.map(([body]) => body.subject_id)

beforeEach(() => {
  vi.clearAllMocks()
  completeWithSubjectsFor()
})

describe('NewPlanPage — ementário', () => {
  it('ao tentar de novo, só gera os planos que falharam', async () => {
    await uploadEmentario()
    await toggle('Cálculo I')
    await toggle('Física I')
    await toggle('Química Geral')
    await continueFromSelection()
    await goToConfigure()

    mockGenerate
      .mockResolvedValueOnce({ plan: { id: 'plan-0' } })
      .mockRejectedValueOnce(new ApiError(502, { error: 'A IA não respondeu.' }))
      .mockResolvedValueOnce({ plan: { id: 'plan-2' } })
    await generateAll()
    await screen.findByText('A IA não respondeu.')
    expect(generatedSubjectIds()).toEqual(['subject-0', 'subject-1'])

    mockGenerate.mockClear()
    mockGenerate.mockResolvedValue({ plan: { id: 'plan-x' } })
    await generateAll()

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/dashboard'))
    expect(generatedSubjectIds()).toEqual(['subject-1', 'subject-2'])
  })

  it('mudar a escolha depois de analisar não paga de novo pelas disciplinas já analisadas', async () => {
    await uploadEmentario()
    await toggle('Cálculo I')
    await toggle('Física I')
    await continueFromSelection()

    await user.click(screen.getByRole('button', { name: /^Voltar$/ }))
    await toggle('Química Geral')
    await continueFromSelection()

    expect(mockCompleteEmentario).toHaveBeenCalledTimes(2)
    expect(mockCompleteEmentario.mock.calls[1][0]).toEqual([ENTRIES[2]])

    await goToConfigure()
    mockGenerate.mockResolvedValue({ plan: { id: 'plan-x' } })
    await generateAll()

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/dashboard'))
    expect(generatedSubjectIds()).toEqual(['subject-0', 'subject-1', 'subject-2'])
  })

  it('desmarcar uma disciplina já analisada não gera plano para ela', async () => {
    await uploadEmentario()
    await toggle('Cálculo I')
    await toggle('Física I')
    await continueFromSelection()

    await user.click(screen.getByRole('button', { name: /^Voltar$/ }))
    await user.click(screen.getByRole('button', { name: 'Remover Física I' }))
    await continueFromSelection()

    expect(mockCompleteEmentario).toHaveBeenCalledOnce()

    await goToConfigure()
    mockGenerate.mockResolvedValue({ plan: { id: 'plan-x' } })
    await generateAll()

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/dashboard'))
    expect(generatedSubjectIds()).toEqual(['subject-0'])
  })
})

describe('NewPlanPage — dias por semana', () => {
  const openConfigure = async () => {
    await uploadEmentario()
    await toggle('Cálculo I')
    await continueFromSelection()
    await goToConfigure()
  }

  it('mostra só a contagem de dias, sem nomes de dia da semana', async () => {
    await openConfigure()

    for (const count of [1, 2, 3, 4, 5, 6, 7])
      expect(screen.getByRole('button', { name: String(count) })).toBeInTheDocument()
    for (const weekday of ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'])
      expect(screen.queryByText(weekday)).not.toBeInTheDocument()
  })

  it('envia a contagem escolhida e o formato vídeos ao gerar o plano', async () => {
    await openConfigure()
    await user.click(screen.getByRole('button', { name: '3' }))
    expect(screen.getByText('3×')).toBeInTheDocument()

    mockGenerate.mockResolvedValue({ plan: { id: 'plan-x' } })
    await generateAll()

    await waitFor(() => expect(mockGenerate).toHaveBeenCalled())
    expect(mockGenerate.mock.calls[0][0]).toMatchObject({ days_per_week: 3 })
  })
})
