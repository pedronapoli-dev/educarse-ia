import { NextRequest, NextResponse } from 'next/server'
import { createSupabaseMiddlewareClient } from './lib/supabase-server'
import { buildContentSecurityPolicy, createNonce } from './lib/security-headers'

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

  const { pathname } = request.nextUrl

  if (!session && !PUBLIC_PATHS.includes(pathname)) {
    return NextResponse.redirect(new URL('/login', request.url))
  }
  if (session && (pathname === '/login' || pathname === '/')) {
    return NextResponse.redirect(new URL('/dashboard', request.url))
  }
  return response
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|icon|opengraph-image|robots.txt|sitemap.xml|api|auth).*)'],
}
