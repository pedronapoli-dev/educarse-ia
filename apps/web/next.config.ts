import path from 'node:path'
import type { NextConfig } from 'next'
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

export default nextConfig
