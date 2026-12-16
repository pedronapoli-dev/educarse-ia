'use client'

import { useEffect, useRef, useState } from 'react'

// Cloudflare Turnstile, the CAPTCHA that Supabase Auth checks on sign-in, sign-up
// and password reset. Explicit rendering keeps the widget's lifetime tied to this
// component; the script is loaded once per page and shared by every mount.
const TURNSTILE_SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'

interface TurnstileRenderOptions {
  sitekey:            string
  callback:           (token: string) => void
  'expired-callback': () => void
  'error-callback':   () => void
  language:           string
  theme:              'light' | 'dark' | 'auto'
}

interface Turnstile {
  render: (container: HTMLElement, options: TurnstileRenderOptions) => string
  remove: (widgetId: string) => void
}

declare global {
  interface Window { turnstile?: Turnstile }
}

let turnstileLoader: Promise<Turnstile> | null = null

const loadTurnstile = (): Promise<Turnstile> => {
  if (window.turnstile) return Promise.resolve(window.turnstile)
  turnstileLoader ??= new Promise<Turnstile>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = TURNSTILE_SCRIPT_URL
    script.onload = () => {
      if (window.turnstile) resolve(window.turnstile)
      else reject(new Error('Turnstile script loaded without window.turnstile'))
    }
    script.onerror = () => {
      // A later mount may try again (e.g. after a flaky network).
      turnstileLoader = null
      script.remove()
      reject(new Error('Turnstile script failed to load'))
    }
    document.head.appendChild(script)
  })
  return turnstileLoader
}

interface TurnstileWidgetProps {
  siteKey: string
  // Called with a fresh token when the challenge passes, and with null when the
  // token expires or the challenge fails. Each token is valid for one request.
  onToken: (token: string | null) => void
}

export const TurnstileWidget = ({ siteKey, onToken }: TurnstileWidgetProps) => {
  const containerRef = useRef<HTMLDivElement>(null)
  const onTokenRef = useRef(onToken)
  const [loadFailed, setLoadFailed] = useState(false)

  useEffect(() => { onTokenRef.current = onToken }, [onToken])

  useEffect(() => {
    let widgetId: string | null = null
    let isMounted = true

    loadTurnstile()
      .then(turnstile => {
        if (!isMounted || !containerRef.current) return
        widgetId = turnstile.render(containerRef.current, {
          sitekey:            siteKey,
          callback:           token => onTokenRef.current(token),
          'expired-callback': () => onTokenRef.current(null),
          'error-callback':   () => onTokenRef.current(null),
          language:           'pt-br',
          theme:              'light',
        })
      })
      .catch((error: unknown) => {
        console.error('[turnstile]', error)
        if (isMounted) setLoadFailed(true)
      })

    return () => {
      isMounted = false
      if (widgetId !== null) window.turnstile?.remove(widgetId)
    }
  }, [siteKey])

  if (loadFailed) {
    return (
      <p role="alert" className="rounded-md bg-danger-soft p-3.5 text-sm text-on-danger-soft ring-1 ring-inset ring-danger/20">
        Não foi possível carregar a verificação de segurança. Recarregue a página ou desative
        bloqueadores de conteúdo para este site.
      </p>
    )
  }

  return <div ref={containerRef} className="flex justify-center" />
}
