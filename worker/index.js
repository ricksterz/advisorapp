// Runs only for /assets/* (see run_worker_first in wrangler.jsonc); every
// other request is served by the static-asset host directly.
//
// Why it exists: a missing file is answered with HTML (404.html under
// not_found_handling "404-page"; historically index.html under
// "single-page-application"), and _headers marks /assets/* as immutable for
// a year. During a deploy rollout a browser can get the new index.html from
// one edge and ask another for a bundle that isn't there yet; it then caches
// that HTML under the bundle's hashed name and shows a blank page until its
// cache is cleared. A missing asset must be a 404 that nothing keeps, so the
// next load fetches the real file.

const IMMUTABLE = 'public, max-age=31536000, immutable'

export function isSpaFallback(pathname, response) {
  if (!pathname.startsWith('/assets/')) return false
  return (response.headers.get('content-type') || '').includes('text/html')
}

export default {
  async fetch(request, env) {
    const response = await env.ASSETS.fetch(request)
    const { pathname } = new URL(request.url)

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
