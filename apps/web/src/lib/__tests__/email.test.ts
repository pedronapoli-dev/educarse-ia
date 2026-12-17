import { describe, it, expect } from 'vitest'
import { isValidEmail } from '../email'

describe('isValidEmail', () => {
  it.each(['aluno@exemplo.com', 'nome.sobrenome+tag@uni.edu.br', ' aluno@exemplo.com '])('aceita %s', (email) => {
    expect(isValidEmail(email)).toBe(true)
  })

  it.each(['', 'aluno', 'aluno@', '@exemplo.com', 'aluno@exemplo', 'aluno @exemplo.com', 'aluno@exemplo..com'])('recusa "%s"', (email) => {
    expect(isValidEmail(email)).toBe(false)
  })
})
