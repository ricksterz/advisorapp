import { describe, expect, it } from 'vitest'
import worker, { isSpaFallback } from '../../worker/index.js'

const html = () => new Response('<!doctype html>', { headers: { 'content-type': 'text/html; charset=utf-8' } })
const js = () => new Response('export {}', { headers: { 'content-type': 'text/javascript' } })
const env = (make) => ({ ASSETS: { fetch: async () => make() } })

describe('asset worker', () => {
  it('turns the SPA shell served for a missing bundle into an uncached 404', async () => {
    const res = await worker.fetch(new Request('https://x.test/assets/index-missing.js'), env(html))
    expect(res.status).toBe(404)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(res.headers.get('content-type')).toMatch(/^text\/plain/)
  })

  it('passes a real bundle through with the long immutable cache', async () => {
    const res = await worker.fetch(new Request('https://x.test/assets/index-abc.js'), env(js))
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('text/javascript')
    expect(res.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
    expect(await res.text()).toBe('export {}')
  })

  it('only treats HTML under /assets/ as a fallback', () => {
    expect(isSpaFallback('/firm/105958', html())).toBe(false)
    expect(isSpaFallback('/assets/index-abc.css', js())).toBe(false)
    expect(isSpaFallback('/assets/index-abc.css', html())).toBe(true)
  })
})
