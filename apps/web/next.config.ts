import path from 'node:path'
import type { NextConfig } from 'next'
import { withSentryConfig } from '@sentry/nextjs/config'
import { STATIC_SECURITY_HEADERS } from './src/lib/security-headers'

const nextConfig: NextConfig = {
  transpilePackages: ['@educarseia/types'],
  turbopack: {
    root: path.resolve(__dirname, '../..'),
  },
  // The Content-Security-Policy is per request (it carries a nonce): see src/proxy.ts.
  headers: async () => [
    { source: '/:path*', headers: [...STATIC_SECURITY_HEADERS] },
  ],
}

// Uploads source maps when SENTRY_AUTH_TOKEN, SENTRY_ORG and SENTRY_PROJECT are set (Vercel
// production and preview builds); without them the build skips the upload.
export default withSentryConfig(nextConfig, {
  silent:    !process.env.CI,
  telemetry: false,
  sourcemaps: { disable: !process.env.SENTRY_AUTH_TOKEN },
})
