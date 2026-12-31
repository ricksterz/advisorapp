import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import worker, {
  ARCHIVE_PATH,
  FIRMS_PATH,
  PAGES_ARCHIVE_URL,
  PAGES_FIRMS_URL,
  SECURITY_HEADERS,
  archivedFirmHtml,
  firmCrdFromPath,
  isSpaFallback,
  publishedFirms,
  publishedJson,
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

  it('serves archived_firms.json from the Pages deploy without the immutable asset cache', async () => {
    const body = '{"generated_at":"2026-12-28T00:08:52+00:00","count":1,"firms":[{"crd":2993}]}'
    const res = await publishedJson(PAGES_ARCHIVE_URL, async (url) => {
      expect(url).toBe(PAGES_ARCHIVE_URL)
      return new Response(body, { status: 200 })
    })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('application/json; charset=utf-8')
    expect(res.headers.get('cache-control')).toBe('public, max-age=3600')
    expect(await res.text()).toBe(body)
    expectSecurityHeaders(res)
  })

  it('parses a firm CRD from the profile path', () => {
    expect(firmCrdFromPath('/firm/2993')).toBe(2993)
    expect(firmCrdFromPath('/firm/2993/')).toBe(2993)
    expect(firmCrdFromPath('/firm/abc')).toBeNull()
    expect(firmCrdFromPath('/pulse')).toBeNull()
  })

  it('returns 200 for an archived firm whose prerendered file is missing', async () => {
    vi.stubGlobal('fetch', async (url) => {
      expect(url).toBe(PAGES_ARCHIVE_URL)
      return new Response(
        JSON.stringify({
          firms: [
            {
              crd: 2993,
              business_name: 'H.M. PAYSON',
              legal_name: 'H. M. PAYSON & CO.',
              state: 'FL',
              aum_total: 9089039931,
              employees_advisory: 29,
              disciplinary_flag_count: 0,
              last_seen: '2026-09-10',
            },
          ],
        }),
        { status: 200 },
      )
    })
    const res = await worker.fetch(new Request('https://open-disclosure.com/firm/2993'), {
      ASSETS: {
        fetch: async (req) => {
          const path = new URL(req.url).pathname
          if (path === '/firm/2993') {
            return new Response('<!doctype html><meta name="robots" content="noindex">', {
              status: 404,
              headers: { 'content-type': 'text/html; charset=utf-8' },
            })
          }
          if (path === '/index.html') {
            return new Response(
              '<!doctype html><html><head><title>Open Disclosure</title><meta name="description" content="home" /><link rel="canonical" href="https://open-disclosure.com/" /></head><body><div id="root"></div></body></html>',
              {
                status: 200,
                headers: { 'content-type': 'text/html; charset=utf-8' },
              },
            )
          }
          return new Response('missing', { status: 404 })
        },
      },
    })
    expect(res.status).toBe(200)
    const html = await res.text()
    expect(html).toContain('id="root"')
    expect(html).toContain('H.M. PAYSON (CRD 2993, FL): archival AUM')
    expect(html).toContain('https://open-disclosure.com/firm/2993')
    expect(html).toContain('Last-known regulatory AUM is $9.1B')
    expect(html).not.toContain('href="https://open-disclosure.com/"')
    expectSecurityHeaders(res)
  })

  it('injects unique archived firm HTML into the SPA shell', () => {
    const html = archivedFirmHtml(
      '<html><head><title>Home</title></head><body><div id="root"></div></body></html>',
      { crd: 2993, business_name: 'H.M. PAYSON', state: 'FL', aum_total: 9.1e9, last_seen: '2026-09-10' },
    )
    expect(html).toContain('<h1>H.M. PAYSON</h1>')
    expect(html).toContain('BreadcrumbList')
  })

  it('keeps a real 404 for a CRD that is neither listed nor archived', async () => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ firms: [{ crd: 2993 }] }), { status: 200 }))
    const notFound = '<!doctype html><meta name="robots" content="noindex"><title>Page not found · Open Disclosure</title>'
    const res = await worker.fetch(new Request('https://open-disclosure.com/firm/1'), {
      ASSETS: {
        fetch: async () =>
          new Response(notFound, { status: 404, headers: { 'content-type': 'text/html; charset=utf-8' } }),
      },
    })
    expect(res.status).toBe(404)
    expect(await res.text()).toContain('noindex')
    expectSecurityHeaders(res)
  })

  it('passes a prerendered firm page through without the immutable asset cache', async () => {
    const res = await worker.fetch(new Request('https://open-disclosure.com/firm/105958'), {
      ASSETS: {
        fetch: async () =>
          new Response('<!doctype html><title>VANGUARD</title>', {
            status: 200,
            headers: { 'content-type': 'text/html; charset=utf-8' },
          }),
      },
    })
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).not.toBe('public, max-age=31536000, immutable')
    expect(await res.text()).toContain('VANGUARD')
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
