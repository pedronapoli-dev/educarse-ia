import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, act } from '@testing-library/react'
import { TurnstileWidget } from '../TurnstileWidget'

type RenderOptions = { sitekey: string; callback: (token: string) => void; 'expired-callback': () => void; language: string }

const renderMock = vi.fn((_container: HTMLElement, _options: RenderOptions) => 'widget-1')
const removeMock = vi.fn()

beforeEach(() => {
  vi.clearAllMocks()
  window.turnstile = { render: renderMock, remove: removeMock }
})

afterEach(() => { delete window.turnstile })

const renderedOptions = (): RenderOptions => renderMock.mock.calls[0][1]

describe('TurnstileWidget', () => {
  it('renderiza o desafio com a site key, em português', async () => {
    render(<TurnstileWidget siteKey="site-key" onToken={vi.fn()} />)
    await vi.waitFor(() => expect(renderMock).toHaveBeenCalled())
    expect(renderedOptions()).toMatchObject({ sitekey: 'site-key', language: 'pt-br' })
  })

  it('repassa o token e o descarta quando expira', async () => {
    const onToken = vi.fn()
    render(<TurnstileWidget siteKey="site-key" onToken={onToken} />)
    await vi.waitFor(() => expect(renderMock).toHaveBeenCalled())
    act(() => renderedOptions().callback('token-abc'))
    act(() => renderedOptions()['expired-callback']())
    expect(onToken.mock.calls).toEqual([['token-abc'], [null]])
  })

  it('remove o widget ao desmontar', async () => {
    const { unmount } = render(<TurnstileWidget siteKey="site-key" onToken={vi.fn()} />)
    await vi.waitFor(() => expect(renderMock).toHaveBeenCalled())
    unmount()
    expect(removeMock).toHaveBeenCalledWith('widget-1')
  })
})
