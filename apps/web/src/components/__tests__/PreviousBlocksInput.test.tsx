import { describe, it, expect, vi } from 'vitest'
import { useState } from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MAX_LABEL_CHARS, MAX_PREVIOUS_BLOCKS } from '@/types'
import { PreviousBlocksInput, parsePreviousBlocks } from '../PreviousBlocksInput'

const topics = (count: number) => Array.from({ length: count }, (_, index) => `T${index}`).join(', ')

const ControlledInput = ({ initial = '', onChange = vi.fn() }: { initial?: string; onChange?: (value: string) => void }) => {
  const [value, setValue] = useState(initial)
  return <PreviousBlocksInput id="prev-blocks" value={value} onChange={next => { onChange(next); setValue(next) }} />
}

describe('parsePreviousBlocks', () => {
  it('separa por vírgula, tira espaços e descarta vazios', () => {
    expect(parsePreviousBlocks(' Integrais , Limites,, ')).toEqual(['Integrais', 'Limites'])
  })

  it('devolve undefined quando não há tópico', () => {
    expect(parsePreviousBlocks(' , ')).toBeUndefined()
  })
})

describe('PreviousBlocksInput', () => {
  it(`não deixa acrescentar o ${MAX_PREVIOUS_BLOCKS + 1}º tópico`, async () => {
    const user = userEvent.setup()
    render(<ControlledInput initial={topics(MAX_PREVIOUS_BLOCKS)} />)
    const input = screen.getByRole('textbox')

    await user.type(input, ', Derivadas')

    expect(parsePreviousBlocks((input as HTMLInputElement).value)).toHaveLength(MAX_PREVIOUS_BLOCKS)
    expect(screen.getByText(`${MAX_PREVIOUS_BLOCKS} de ${MAX_PREVIOUS_BLOCKS} tópicos`)).toBeInTheDocument()
  })

  it('mostra quantos tópicos já foram informados', () => {
    render(<ControlledInput initial="Integrais, Limites" />)
    expect(screen.getByText(`2 de ${MAX_PREVIOUS_BLOCKS} tópicos`)).toBeInTheDocument()
  })

  it('limita o texto ao tamanho que a API aceita', () => {
    render(<ControlledInput />)
    expect(screen.getByRole('textbox')).toHaveAttribute('maxLength', String(MAX_LABEL_CHARS))
  })
})
