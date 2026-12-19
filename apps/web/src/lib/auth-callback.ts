import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { createSupabaseRouteHandlerClient } from '@/lib/supabase-route'

// Trades the one-time `code` Supabase puts on the email link for a session and sends the
// student to `destination`. A failed or missing code goes back to the login with an error.
export const exchangeCodeAndRedirect = async (
  request: NextRequest,
  destination: string,
): Promise<NextResponse> => {
  const { searchParams, origin } = request.nextUrl
  const code = searchParams.get('code')

  if (code) {
    const supabase = await createSupabaseRouteHandlerClient()
    const { error } = await supabase.auth.exchangeCodeForSession(code)
    if (!error) {
      return NextResponse.redirect(new URL(destination, origin))
    }
  }

  return NextResponse.redirect(new URL('/login?error=auth_callback_failed', origin))
}
