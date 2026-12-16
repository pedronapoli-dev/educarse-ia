/**
 * 04-security-headers.spec.ts
 *
 * Pages carry the security headers and the app still runs under the CSP:
 * no violation is reported and a form that needs client JavaScript works.
 *
 * NÃO usa storageState: as páginas públicas bastam para cobrir a política.
 */

import { test, expect, type Page } from '@playwright/test'

test.use({ storageState: { cookies: [], origins: [] } })

// Playwright's init scripts are not subject to the page's CSP, so this listener
// sees every violation, including blocked inline scripts.
const recordCspViolations = async (page: Page): Promise<void> => {
  await page.addInitScript(() => {
    const violations: string[] = []
    Object.defineProperty(window, '__cspViolations', { value: violations })
    document.addEventListener('securitypolicyviolation', (event) => {
      violations.push(`${event.violatedDirective} ${event.blockedURI}`)
    })
  })
}

const readCspViolations = (page: Page): Promise<string[]> =>
  page.evaluate(() => (window as unknown as { __cspViolations: string[] }).__cspViolations)

test.describe('Cabeçalhos de segurança', () => {
  test('páginas enviam CSP com nonce e os cabeçalhos fixos', async ({ page }) => {
    const response = await page.goto('/')
    expect(response).not.toBeNull()
    const headers = response!.headers()

    expect(headers['content-security-policy']).toMatch(/script-src [^;]*'nonce-[^']+'/)
    expect(headers['content-security-policy']).toContain("frame-ancestors 'none'")
    expect(headers['x-content-type-options']).toBe('nosniff')
    expect(headers['x-frame-options']).toBe('DENY')
    expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin')
    expect(headers['strict-transport-security']).toContain('max-age=')
  })

  test('cada carregamento recebe um nonce diferente', async ({ page }) => {
    const nonceOf = (policy: string | undefined) => policy?.match(/'nonce-([^']+)'/)?.[1]
    const first = await page.goto('/termos')
    const second = await page.goto('/termos')
    expect(nonceOf(first!.headers()['content-security-policy']))
      .not.toBe(nonceOf(second!.headers()['content-security-policy']))
  })

  test('a página hidrata sob a CSP sem violações', async ({ page }) => {
    await recordCspViolations(page)
    await page.goto('/login')

    // O erro de login só aparece se o JavaScript do cliente rodou
    await page.fill('#email', 'ninguem@example.com')
    await page.fill('#password', 'senha-errada-123')
    await page.click('button[type="submit"]')
    await expect(page.locator('text=/inválid|incorret|erro|invalid|unauthorized/i').first()).toBeVisible({ timeout: 8_000 })

    expect(await readCspViolations(page)).toEqual([])
  })
})
