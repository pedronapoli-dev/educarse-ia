'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { Plus, LogOut, Settings } from 'lucide-react'
import { createClient } from '@/lib/supabase'
import { cn } from '@/lib/utils'
import { BrandMark } from '@/components/BrandMark'
import { NAVBAR_HIDDEN_PATHS, PUBLIC_PATHS } from '@/lib/public-paths'

export const Navbar = () => {
  const pathname = usePathname()
  const router   = useRouter()

  // Only public pages can be opened without a session; the proxy guards the rest.
  const isPublicPage = PUBLIC_PATHS.includes(pathname)
  // null = not known yet
  const [isAuthenticated, setIsAuthenticated] = useState<boolean | null>(null)

  useEffect(() => {
    if (!isPublicPage) return
    let cancelled = false
    createClient().auth.getSession().then(({ data }) => {
      if (!cancelled) setIsAuthenticated(data.session !== null)
    })
    return () => { cancelled = true }
  }, [isPublicPage, pathname])

  if (NAVBAR_HIDDEN_PATHS.includes(pathname)) return null

  const isAnonymous = isPublicPage && isAuthenticated !== true

  const handleLogout = async () => {
    const supabase = createClient()
    await supabase.auth.signOut()
    router.push('/login')
    router.refresh()
  }

  const navLinkClass = (href: string) =>
    cn(
      'rounded-md px-3 py-1.5 text-sm font-medium transition-colors duration-fast ease-standard',
      pathname === href
        ? 'bg-surface-muted text-text'
        : 'text-text-muted hover:bg-surface-muted hover:text-text',
    )

  return (
    <header className="sticky top-0 z-40 bg-surface border-b border-border">
      <nav className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8" aria-label="Global">
        <div className="flex h-14 items-center justify-between">

          {/* Logo / wordmark */}
          <Link href={isAnonymous ? '/' : '/dashboard'} className="flex items-center gap-2.5 group">
            <BrandMark />
            <span className="text-sm font-semibold tracking-tight text-text group-hover:text-primary transition-colors duration-fast ease-standard">
              educar-se-ia
            </span>
          </Link>

          {/* Navegação direita */}
          {isAnonymous ? (
            // Visitante: sem controles de sessão. Enquanto o estado é desconhecido, a barra fica vazia.
            isAuthenticated === false && (
              <Link href="/login" className="btn-primary py-1.5 px-4">
                Entrar
              </Link>
            )
          ) : (
          <div className="flex items-center gap-x-1">
            <Link
              href="/dashboard"
              className={cn(navLinkClass('/dashboard'), 'hidden sm:inline-block')}
            >
              Planos
            </Link>

            <Link href="/plan/new" title="Novo plano" className="btn-primary ml-2 py-1.5 px-2 sm:px-4">
              <Plus size={14} aria-hidden="true" />
              <span className="hidden sm:inline">Novo plano</span>
            </Link>

            <Link
              href="/conta"
              title="Minha conta"
              className={cn(navLinkClass('/conta'), 'ml-1 p-2')}
            >
              <Settings size={15} aria-hidden="true" />
            </Link>

            <button
              onClick={handleLogout}
              title="Sair"
              className="btn-ghost ml-1 p-2"
            >
              <LogOut size={15} aria-hidden="true" />
            </button>
          </div>
          )}

        </div>
      </nav>
    </header>
  )
}
