/**
 * Unit tests for apps/api/src/lib/mcp/resourceTools.ts
 *
 * The YouTube lookup is optional context for plan generation: any failure
 * (timeout, network error, bad payload) must return no links instead of throwing.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { searchYoutubeEducation, YOUTUBE_TIMEOUT_MS } from '../resourceTools'

const mockFetch = vi.fn()

const youtubeResponse = (items: unknown[]) => new Response(JSON.stringify({ items }), { status: 200 })

beforeEach(() => {
  vi.stubGlobal('fetch', mockFetch)
  vi.stubEnv('YOUTUBE_API_KEY', 'test-key')
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  mockFetch.mockReset()
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('searchYoutubeEducation', () => {
  it('returns watch links for video results', async () => {
    // given
    mockFetch.mockResolvedValueOnce(youtubeResponse([
      { id: { videoId: 'abc123' }, snippet: { title: 'Limites', channelTitle: 'Canal Exatas' } },
    ]))
    // when
    const results = await searchYoutubeEducation({ query: 'Cálculo Limites', max_results: 1 })
    // then
    expect(results).toEqual([
      { title: 'Limites', channel: 'Canal Exatas', url: 'https://www.youtube.com/watch?v=abc123', duration_hint: 'ver no YouTube' },
    ])
  })

  it('skips results without a videoId instead of building a watch?v=undefined link', async () => {
    // given: a channel and a playlist mixed with a video
    mockFetch.mockResolvedValueOnce(youtubeResponse([
      { id: { channelId: 'UC1' }, snippet: { title: 'Canal' } },
      { id: { playlistId: 'PL1' }, snippet: { title: 'Playlist' } },
      { id: { videoId: '' }, snippet: { title: 'Vazio' } },
      { id: { videoId: 'vid1' }, snippet: { title: 'Aula' } },
    ]))
    // when
    const results = await searchYoutubeEducation({ query: 'Cálculo' })
    // then
    expect(results.map(result => result.url)).toEqual(['https://www.youtube.com/watch?v=vid1'])
  })

  it('returns no links when the request rejects', async () => {
    // given
    mockFetch.mockRejectedValueOnce(new TypeError('fetch failed'))
    // when / then
    await expect(searchYoutubeEducation({ query: 'Cálculo' })).resolves.toEqual([])
    expect(console.warn).toHaveBeenCalled()
  })

  it('aborts the request after the timeout and returns no links', async () => {
    // given: an API that never answers until aborted
    vi.useFakeTimers()
    mockFetch.mockImplementationOnce((_url: string, init: { signal: AbortSignal }) => new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(init.signal.reason))
    }))
    // when
    const search = searchYoutubeEducation({ query: 'Cálculo' })
    await vi.advanceTimersByTimeAsync(YOUTUBE_TIMEOUT_MS)
    // then
    await expect(search).resolves.toEqual([])
  })

  it('returns no links when the body is not valid JSON', async () => {
    // given
    mockFetch.mockResolvedValueOnce(new Response('<html>quota</html>', { status: 200 }))
    // when / then
    await expect(searchYoutubeEducation({ query: 'Cálculo' })).resolves.toEqual([])
  })

  it('returns no links on a non-2xx response', async () => {
    // given
    mockFetch.mockResolvedValueOnce(new Response('{}', { status: 403 }))
    // when / then
    await expect(searchYoutubeEducation({ query: 'Cálculo' })).resolves.toEqual([])
  })

  it('does not call the API without a key', async () => {
    // given
    vi.stubEnv('YOUTUBE_API_KEY', '')
    // when / then
    await expect(searchYoutubeEducation({ query: 'Cálculo' })).resolves.toEqual([])
    expect(mockFetch).not.toHaveBeenCalled()
  })
})
