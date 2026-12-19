import type { NextRequest } from 'next/server'
import { exchangeCodeAndRedirect } from '@/lib/auth-callback'
import { getSafeRedirectPath } from '@/lib/safe-redirect'

// Email confirmation link. Supabase only honors a redirect URL that matches its allow-list,
// and the ones sent in emails carry no query string, so `next` only serves links already sent.
export const GET = (request: NextRequest) => {
  const { searchParams, origin } = request.nextUrl
  const destination = getSafeRedirectPath(searchParams.get('next'), origin, '/dashboard')
  return exchangeCodeAndRedirect(request, destination)
}
