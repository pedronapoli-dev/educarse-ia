import { describe, it, expect } from 'vitest'
import { getSafeRedirectPath } from '../safe-redirect'

const ORIGIN = 'https://app.example.com'
const FALLBACK = '/dashboard'

describe('getSafeRedirectPath', () => {
  it.each([
    ['/dashboard', '/dashboard'],
    ['/auth/reset-password', '/auth/reset-password'],
    ['/planos?plan=pro#top', '/planos?plan=pro#top'],
  ])('mantém o caminho interno %s', (next, expected) => {
    expect(getSafeRedirectPath(next, ORIGIN, FALLBACK)).toBe(expected)
  })

  it.each([
    ['//evil.com'],
    ['//evil.com/dashboard'],
    ['/\\evil.com'],
    ['/\t/evil.com'],
    ['https://evil.com'],
    ['javascript:alert(1)'],
    ['dashboard'],
    [''],
  ])('usa o destino padrão para %j', (next) => {
    expect(getSafeRedirectPath(next, ORIGIN, FALLBACK)).toBe(FALLBACK)
  })

  it('usa o destino padrão sem parâmetro next', () => {
    expect(getSafeRedirectPath(null, ORIGIN, FALLBACK)).toBe(FALLBACK)
  })
})
