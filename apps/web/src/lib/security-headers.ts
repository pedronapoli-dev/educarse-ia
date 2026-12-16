// Security headers for the web app. The CSP is built per request in proxy.ts
// (it carries a nonce); the static headers go on every response via next.config.ts.

export interface ContentSecurityPolicyOptions {
  nonce:         string
  isDevelopment: boolean
  supabaseUrl:   string
  apiUrl:        string
}

const TURNSTILE_ORIGIN = 'https://challenges.cloudflare.com'

export const createNonce = (): string => btoa(crypto.randomUUID())

// Scripts run only with this request's nonce; 'strict-dynamic' lets them load the
// chunks they need. Styles keep 'unsafe-inline': sonner injects a <style> tag and
// React style attributes cannot carry a nonce. Stripe Checkout and YouTube are
// plain navigations, so they need no entry here. Turnstile (the login CAPTCHA)
// loads a script and an iframe from challenges.cloudflare.com; browsers without
// 'strict-dynamic' support fall back to the host in script-src.
export const buildContentSecurityPolicy = ({
  nonce, isDevelopment, supabaseUrl, apiUrl,
}: ContentSecurityPolicyOptions): string => {
  const scriptSources = ["'self'", `'nonce-${nonce}'`, "'strict-dynamic'", TURNSTILE_ORIGIN]
  // React uses eval in development to rebuild server error stacks; never in production.
  if (isDevelopment) scriptSources.push("'unsafe-eval'")

  const directives = [
    "default-src 'self'",
    `script-src ${scriptSources.join(' ')}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob: data:",
    "font-src 'self'",
    `connect-src 'self' ${new URL(supabaseUrl).origin} ${new URL(apiUrl).origin}`,
    `frame-src ${TURNSTILE_ORIGIN}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ]
  if (!isDevelopment) directives.push('upgrade-insecure-requests')
  return directives.join('; ')
}

export const STATIC_SECURITY_HEADERS: readonly { key: string; value: string }[] = [
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
  { key: 'X-Content-Type-Options',    value: 'nosniff' },
  // Legacy twin of frame-ancestors, also covering responses the proxy skips.
  { key: 'X-Frame-Options',           value: 'DENY' },
  { key: 'Referrer-Policy',           value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy',        value: 'camera=(), microphone=(), geolocation=(), browsing-topics=()' },
]
