import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import worker, {
  FIRMS_PATH,
  PAGES_FIRMS_URL,
  SECURITY_HEADERS,
  isSpaFallback,
  publishedFirms,
} from '../../worker/index.js'

const html = () => new Response('<!doctype html>', { headers: { 'content-type': 'text/html; charset=utf-8' } })
const js = () => new Response('export {}', { headers: { 'content-type': 'text/javascript' } })
const env = (make) => ({ ASSETS: { fetch: async () => make() } })

function securityHeadersFromFile() {
  const text = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), '../public/_headers'),
    'utf8',
  )
  const lines = text.split('\n')
  const start = lines.findIndex((line) => line.trim() === '/*')
  const headers = {}
  for (const line of lines.slice(start + 1)) {
    if (line.trim() !== '' && !/^\s/.test(line)) break
    const match = line.match(/^\s+([^:]+):\s*(.*)$/)
    if (match) headers[match[1]] = match[2]
  }
  return headers
}

function expectSecurityHeaders(response) {
  const expected = securityHeadersFromFile()
  expect(Object.keys(expected).sort()).toEqual(Object.keys(SECURITY_HEADERS).sort())
  for (const [name, value] of Object.entries(expected)) {
    expect(response.headers.get(name), name).toBe(value)
  }
}

describe('asset worker', () => {
  it('keeps worker security headers identical to frontend/public/_headers', () => {
    expect(SECURITY_HEADERS).toEqual(securityHeadersFromFile())
  })

  it('turns the SPA shell served for a missing bundle into an uncached 404', async () => {
    const res = await worker.fetch(new Request('https://x.test/assets/index-missing.js'), env(html))
    expect(res.status).toBe(404)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(res.headers.get('content-type')).toMatch(/^text\/plain/)
    expectSecurityHeaders(res)
  })

  it('passes a real bundle through with the long immutable cache', async () => {
    const res = await worker.fetch(new Request('https://x.test/assets/index-abc.js'), env(js))
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('text/javascript')
    expect(res.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
    expect(await res.text()).toBe('export {}')
    expectSecurityHeaders(res)
  })

  it('only treats HTML under /assets/ as a fallback', () => {
    expect(isSpaFallback('/firm/105958', html())).toBe(false)
    expect(isSpaFallback('/assets/index-abc.css', js())).toBe(false)
    expect(isSpaFallback('/assets/index-abc.css', html())).toBe(true)
  })

  it('serves firms.json from the Pages deploy without the immutable asset cache', async () => {
    const body = '{"generated_at":"2026-12-16T05:09:30+00:00"}'
    const res = await publishedFirms(async (url) => {
      expect(url).toBe(PAGES_FIRMS_URL)
      return new Response(body, { status: 200 })
    })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('application/json; charset=utf-8')
    expect(res.headers.get('cache-control')).toBe('public, max-age=3600')
    expect(res.headers.get('cache-control')).not.toMatch(/immutable/)
    expect(await res.text()).toBe(body)
    expectSecurityHeaders(res)
  })

  it('falls back to the baked firm list when Pages does not answer', async () => {
    vi.stubGlobal('caches', { default: { match: async () => undefined, put: async () => {} } })
    const baked = '{"generated_at":"2026-11-01T00:00:00+00:00"}'
    vi.stubGlobal('fetch', async () => {
      throw new Error('pages down')
    })
    const res = await worker.fetch(new Request(`https://open-disclosure.com${FIRMS_PATH}`), {
      ASSETS: { fetch: async () => new Response(baked, { status: 200, headers: { 'content-type': 'application/json' } }) },
    })
    expect(res.status).toBe(200)
    expect(await res.text()).toBe(baked)
    expect(res.headers.get('content-type')).toBe('application/json')
    expect(res.headers.get('cache-control')).toBe('public, max-age=0, must-revalidate')
    expectSecurityHeaders(res)
  })

  it('adds security headers to a cached firms.json response that lacked them', async () => {
    const body = '{"generated_at":"2026-12-16T05:09:30+00:00"}'
    vi.stubGlobal('caches', {
      default: {
        match: async () =>
          new Response(body, {
            status: 200,
            headers: {
              'content-type': 'application/json; charset=utf-8',
              'cache-control': 'public, max-age=3600',
            },
          }),
        put: async () => {},
      },
    })
    const res = await worker.fetch(new Request(`https://open-disclosure.com${FIRMS_PATH}`), env(js))
    expect(res.status).toBe(200)
    expect(await res.text()).toBe(body)
    expect(res.headers.get('content-type')).toBe('application/json; charset=utf-8')
    expect(res.headers.get('cache-control')).toBe('public, max-age=3600')
    expectSecurityHeaders(res)
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
})
