// Two jobs, both because a filename that does not change has to be served
// deliberately:
//
// /assets/* — a missing file is answered with HTML (404.html under
// not_found_handling "404-page"). _headers marks /assets/* as immutable for
// a year. During a deploy rollout a browser can get the new index.html from
// one edge and ask another for a bundle that isn't there yet; it then caches
// that HTML under the bundle's hashed name and shows a blank page until its
// cache is cleared. A missing asset must be a 404 that nothing keeps.
//
// /firms.json — the monthly GitHub Pages refresh (pages.yml, the 5th) does
// not push to main, and main is pull-request only, so Cloudflare's
// push-triggered build does not run. This worker serves the firm list from
// that Pages deploy, which is where the monthly job writes it. The copy
// baked into the asset bundle at the last build is the fallback when Pages
// is unreachable. Prerendered HTML and sitemap.xml still update on the next
// push, or when CLOUDFLARE_DEPLOY_HOOK is set and the Pages workflow calls it.

const IMMUTABLE = 'public, max-age=31536000, immutable'
const FIRMS_CACHE = 'public, max-age=3600'
const FIRMS_REVALIDATE = 'public, max-age=0, must-revalidate'

export const PAGES_FIRMS_URL = 'https://ricksterz.github.io/advisorapp/firms.json'
export const FIRMS_PATH = '/firms.json'

// frontend/public/_headers applies these to static assets. Responses this
// Worker constructs (and asset responses it rewrites) do not inherit that
// file, so the same set is restated here. Keep the values identical to the
// /* block in _headers; frontend/src/assetWorker.test.js fails on drift.
export const SECURITY_HEADERS = {
  'Content-Security-Policy-Report-Only':
    "default-src 'self'; script-src 'self' 'sha256-E4OXB5h+lYwfyQAUCRqkkc1YFmPZgNKIGFOJSByvSkM=' 'sha256-NJnCleCJVdzLqOo7U+8ei0F5wmN04HLH/IuWGptKpTU=' https://www.googletagmanager.com https://static.cloudflareinsights.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://www.google.com https://*.gstatic.com https://icons.duckduckgo.com https://www.googletagmanager.com https://*.google-analytics.com; connect-src 'self' https://api.adviserinfo.sec.gov https://*.google-analytics.com https://*.analytics.google.com https://www.googletagmanager.com https://cloudflareinsights.com; font-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY',
}

export function isSpaFallback(pathname, response) {
  if (!pathname.startsWith('/assets/')) return false
  return (response.headers.get('content-type') || '').includes('text/html')
}

function applySecurityHeaders(headers) {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    headers.set(name, value)
  }
}

function withSecurityHeaders(response) {
  const out = new Response(response.body, response)
  applySecurityHeaders(out.headers)
  return out
}

function firmsHeaders(cacheControl) {
  return {
    ...SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': cacheControl,
  }
}

/** The published firm list, or null when Pages doesn't return one.
 * `fetchImpl` is injectable for tests. */
export async function publishedFirms(fetchImpl = fetch) {
  const upstream = await fetchImpl(PAGES_FIRMS_URL, { redirect: 'follow' })
  if (!upstream.ok) return null
  return new Response(upstream.body, { status: 200, headers: firmsHeaders(FIRMS_CACHE) })
}

async function serveFirmsJson(request, env, ctx, fetchImpl) {
  const cache = typeof caches === 'undefined' ? null : caches.default
  if (cache) {
    const hit = await cache.match(request)
    if (hit) return withSecurityHeaders(hit)
  }
  try {
    const fresh = await publishedFirms(fetchImpl)
    if (fresh) {
      const put = cache?.put(request, fresh.clone())
      if (put) ctx?.waitUntil?.(put)
      return fresh
    }
  } catch {
    // Pages is down or blocked. The baked snapshot still answers.
  }
  const baked = await env.ASSETS.fetch(request)
  if (!baked.ok) return withSecurityHeaders(baked)
  const out = new Response(baked.body, baked)
  out.headers.set('Cache-Control', FIRMS_REVALIDATE)
  applySecurityHeaders(out.headers)
  return out
}

export default {
  async fetch(request, env, ctx) {
    const { pathname } = new URL(request.url)
    if (pathname === FIRMS_PATH) return serveFirmsJson(request, env, ctx)

    const response = await env.ASSETS.fetch(request)

    if (isSpaFallback(pathname, response)) {
      return new Response('Not found', {
        status: 404,
        headers: {
          ...SECURITY_HEADERS,
          'Cache-Control': 'no-store',
          'Content-Type': 'text/plain; charset=utf-8',
        },
      })
    }

    // _headers may not be applied to responses that pass through a Worker,
    // so restate the long cache a fingerprinted file has earned, and the
    // same security headers static assets already send.
    if (response.ok) {
      const out = new Response(response.body, response)
      out.headers.set('Cache-Control', IMMUTABLE)
      applySecurityHeaders(out.headers)
      return out
    }
    return withSecurityHeaders(response)
  },
}
