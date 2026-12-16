'use client'

import { MAX_LABEL_CHARS, MAX_PREVIOUS_BLOCKS } from '@/types'

/** Tópicos separados por vírgula, sem espaços nem itens vazios; undefined se não houver nenhum. */
export const parsePreviousBlocks = (text: string): string[] | undefined => {
  const blocks = text.split(',').map(block => block.trim()).filter(Boolean)
  return blocks.length > 0 ? blocks : undefined
}

interface PreviousBlocksInputProps {
  id:       string
  value:    string
  onChange: (value: string) => void
}

// A API aceita até MAX_PREVIOUS_BLOCKS tópicos: o campo não deixa passar disso
export const PreviousBlocksInput = ({ id, value, onChange }: PreviousBlocksInputProps) => {
  const count = parsePreviousBlocks(value)?.length ?? 0
  const hintId = `${id}-hint`

  return (
    <>
      <p id={hintId} className="text-xs text-text-subtle mt-0.5 mb-2">
        Separados por vírgula, até {MAX_PREVIOUS_BLOCKS}. Ex: &quot;Integrais, Limites&quot;
      </p>
      <input
        id={id}
        type="text"
        value={value}
        maxLength={MAX_LABEL_CHARS}
        aria-describedby={hintId}
        onChange={event => {
          const nextCount = parsePreviousBlocks(event.target.value)?.length ?? 0
          if (nextCount <= MAX_PREVIOUS_BLOCKS) onChange(event.target.value)
        }}
        placeholder="Nenhum"
      />
      <p aria-live="polite" className="mt-1.5 text-xs text-text-subtle">
        {count} de {MAX_PREVIOUS_BLOCKS} tópicos
      </p>
    </>
  )
}
