'use client'

import { useEffect } from 'react'
import * as Sentry from '@sentry/nextjs'
import './globals.css'

const GlobalError = ({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) => {
  useEffect(() => {
    Sentry.captureException(error)
  }, [error])

  return (
    <html lang="pt-BR">
      <body className="flex min-h-screen items-center justify-center bg-bg font-sans text-text antialiased">
        <main className="max-w-md px-4 text-center">
          <h2 className="font-display text-lg font-semibold">Algo deu errado</h2>
          <p className="mt-2 text-sm text-text-muted">
            Ocorreu um erro inesperado. Tente recarregar a página.
          </p>
          <button onClick={reset} className="btn-primary mt-6">
            Tentar novamente
          </button>
        </main>
      </body>
    </html>
  )
}

export default GlobalError
