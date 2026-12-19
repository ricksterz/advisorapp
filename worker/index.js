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

export function isSpaFallback(pathname, response) {
  if (!pathname.startsWith('/assets/')) return false
  return (response.headers.get('content-type') || '').includes('text/html')
}

function firmsHeaders(cacheControl) {
  return {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': cacheControl,
    'X-Content-Type-Options': 'nosniff',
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
    if (hit) return hit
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
  if (!baked.ok) return baked
  const out = new Response(baked.body, baked)
  out.headers.set('Cache-Control', FIRMS_REVALIDATE)
  out.headers.set('X-Content-Type-Options', 'nosniff')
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
          'Cache-Control': 'no-store',
          'Content-Type': 'text/plain; charset=utf-8',
          'X-Content-Type-Options': 'nosniff',
        },
      })
    }

    // _headers may not be applied to responses that pass through a Worker,
    // so restate the long cache a fingerprinted file has earned.
    if (response.ok) {
      const out = new Response(response.body, response)
      out.headers.set('Cache-Control', IMMUTABLE)
      out.headers.set('X-Content-Type-Options', 'nosniff')
      return out
    }
    return response
  },
}
