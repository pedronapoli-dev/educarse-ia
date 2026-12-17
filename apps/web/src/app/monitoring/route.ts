// Tunnel for browser error events (see MONITORING_TUNNEL_PATH in lib/monitoring.ts). It forwards
// only envelopes for the server's own DSN, and not the request headers (cookies stay here).
export { POST } from '@sentry/nextjs/tunnel'
