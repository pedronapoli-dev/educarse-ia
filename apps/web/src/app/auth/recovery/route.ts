import type { NextRequest } from 'next/server'
import { exchangeCodeAndRedirect } from '@/lib/auth-callback'

// Password reset link: signs the student in with the emailed code and opens the new-password page.
export const GET = (request: NextRequest) =>
  exchangeCodeAndRedirect(request, '/auth/reset-password')
