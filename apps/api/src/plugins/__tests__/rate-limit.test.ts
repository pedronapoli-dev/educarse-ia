/**
 * Tests for the global rate limit (apps/api/src/plugins/rate-limit.ts).
 *
 * In production every connection comes from one of Railway's proxy nodes, so the
 * socket address identifies the node, not the client. `remoteAddress` plays the
 * proxy node here, and X-Real-IP is the client address written by the edge.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { errorHandlerPlugin } from '../error-handler'
import { rateLimitPlugin } from '../rate-limit'

const REQUESTS_PER_MINUTE = 60
const PROXY_NODE = '100.64.0.2'
const OTHER_PROXY_NODE = '100.64.0.3'
const CLIENT = '203.0.113.10'
const OTHER_CLIENT = '203.0.113.20'

let app: FastifyInstance

const buildApp = async () => {
  app = Fastify()
  await app.register(errorHandlerPlugin)
  await app.register(rateLimitPlugin)
  app.get('/ping', async () => ({ ok: true }))
  await app.ready()
}

const ping = (remoteAddress: string, headers: Record<string, string> = {}) =>
  app.inject({ method: 'GET', url: '/ping', remoteAddress, headers })

const exhaustLimit = async (remoteAddress: string, headers: Record<string, string> = {}) => {
  for (let count = 0; count < REQUESTS_PER_MINUTE; count++) {
    expect((await ping(remoteAddress, headers)).statusCode).toBe(200)
  }
}

afterEach(async () => {
  await app.close()
  vi.unstubAllEnvs()
})

describe('behind the Railway edge', () => {
  beforeEach(async () => {
    vi.stubEnv('RAILWAY_ENVIRONMENT_ID', 'env-1')
    await buildApp()
  })

  it('does not block a client because another one used up its limit', async () => {
    await exhaustLimit(PROXY_NODE, { 'x-real-ip': CLIENT })
    expect((await ping(PROXY_NODE, { 'x-real-ip': CLIENT })).statusCode).toBe(429)
    expect((await ping(PROXY_NODE, { 'x-real-ip': OTHER_CLIENT })).statusCode).toBe(200)
  })

  it('does not give a client a new limit on each proxy node', async () => {
    await exhaustLimit(PROXY_NODE, { 'x-real-ip': CLIENT })
    expect((await ping(OTHER_PROXY_NODE, { 'x-real-ip': CLIENT })).statusCode).toBe(429)
  })

  it('does not give a client a new limit when it forges X-Forwarded-For', async () => {
    await exhaustLimit(PROXY_NODE, { 'x-real-ip': CLIENT })
    const response = await ping(OTHER_PROXY_NODE, { 'x-real-ip': CLIENT, 'x-forwarded-for': '198.51.100.1' })
    expect(response.statusCode).toBe(429)
  })

  it.each([
    ['missing', {}],
    ['not an IP', { 'x-real-ip': 'anything' }],
  ])('still limits by socket address when X-Real-IP is %s', async (_label, headers: Record<string, string>) => {
    await exhaustLimit(PROXY_NODE, headers)
    expect((await ping(PROXY_NODE, headers)).statusCode).toBe(429)
  })

  it('answers with the API error shape in Portuguese', async () => {
    await exhaustLimit(PROXY_NODE, { 'x-real-ip': CLIENT })
    const response = await ping(PROXY_NODE, { 'x-real-ip': CLIENT })
    expect(response.statusCode).toBe(429)
    expect(response.headers['retry-after']).toBeDefined()
    expect(response.json()).toEqual({ error: expect.stringMatching(/^Muitas requisições/) })
    // `cooldown` would make the frontend show the skill cooldown notice instead
    expect(response.json()).not.toHaveProperty('cooldown')
  })
})

describe('outside Railway', () => {
  it('ignores X-Real-IP, which the client could forge', async () => {
    vi.stubEnv('RAILWAY_ENVIRONMENT_ID', undefined)
    await buildApp()
    await exhaustLimit(PROXY_NODE, { 'x-real-ip': CLIENT })
    expect((await ping(PROXY_NODE, { 'x-real-ip': OTHER_CLIENT })).statusCode).toBe(429)
  })
})
