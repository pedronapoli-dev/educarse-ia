import { NextRequest, NextResponse } from 'next/server'
import { createSupabaseMiddlewareClient } from './lib/supabase-server'
import { buildContentSecurityPolicy, createNonce } from './lib/security-headers'
import { getSafeRedirectPath } from './lib/safe-redirect'

const PUBLIC_PATHS = ['/', '/login', '/termos', '/privacidade', '/planos']

export const proxy = async (request: NextRequest): Promise<NextResponse> => {
  const contentSecurityPolicy = buildContentSecurityPolicy({
    nonce:         createNonce(),
    isDevelopment: process.env.NODE_ENV === 'development',
    supabaseUrl:   process.env.NEXT_PUBLIC_SUPABASE_URL!,
    apiUrl:        process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001',
  })

  // Next.js reads the nonce from the request's CSP while rendering and puts it on its scripts.
  const requestHeaders = new Headers(request.headers)
  requestHeaders.set('Content-Security-Policy', contentSecurityPolicy)

  const response = NextResponse.next({ request: { headers: requestHeaders } })
  response.headers.set('Content-Security-Policy', contentSecurityPolicy)

  const supabase = createSupabaseMiddlewareClient(request, response)
  const { data: { session } } = await supabase.auth.getSession()

  const { pathname, search, origin, searchParams } = request.nextUrl

  // A página pedida segue em ?next= para o aluno voltar a ela depois de entrar
  if (!session && !PUBLIC_PATHS.includes(pathname)) {
    const loginUrl = new URL('/login', request.url)
    loginUrl.searchParams.set('next', `${pathname}${search}`)
    return NextResponse.redirect(loginUrl)
  }
  if (session && (pathname === '/login' || pathname === '/')) {
    const next = pathname === '/login' ? searchParams.get('next') : null
    return NextResponse.redirect(new URL(getSafeRedirectPath(next, origin, '/dashboard'), request.url))
  }
  return response
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|icon|opengraph-image|robots.txt|sitemap.xml|api|auth|monitoring).*)'],
}
