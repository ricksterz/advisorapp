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
// /firms.json and /archived_firms.json — the monthly GitHub Pages refresh
// (pages.yml, the 5th) does not push to main, and main is pull-request only,
// so Cloudflare's push-triggered build does not run. This worker serves
// those files from that Pages deploy, which is where the monthly job writes
// them. The copy baked into the asset bundle at the last build is the
// fallback when Pages is unreachable. Prerendered HTML and sitemap.xml still
// update on the next push, or when CLOUDFLARE_DEPLOY_HOOK is set and the
// Pages workflow calls it.
//
// /firm/<crd> — an archived CRD must be HTTP 200 even when the last
// Cloudflare build has not yet written firm/<crd>.html. An unknown CRD
// stays a real 404 with the noindex 404 page.

const IMMUTABLE = 'public, max-age=31536000, immutable'
const FIRMS_CACHE = 'public, max-age=3600'
const FIRMS_REVALIDATE = 'public, max-age=0, must-revalidate'

export const PAGES_FIRMS_URL = 'https://ricksterz.github.io/advisorapp/firms.json'
export const PAGES_ARCHIVE_URL = 'https://ricksterz.github.io/advisorapp/archived_firms.json'
export const FIRMS_PATH = '/firms.json'
export const ARCHIVE_PATH = '/archived_firms.json'

const FIRM_PATH = /^\/firm\/(\d+)\/?$/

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

export function firmCrdFromPath(pathname) {
  const match = pathname.match(FIRM_PATH)
  return match ? Number(match[1]) : null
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

function jsonHeaders(cacheControl) {
  return {
    ...SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': cacheControl,
  }
}

/** The published JSON file, or null when Pages doesn't return one.
 * `fetchImpl` is injectable for tests. */
export async function publishedJson(url, fetchImpl = fetch) {
  const upstream = await fetchImpl(url, { redirect: 'follow' })
  if (!upstream.ok) return null
  return new Response(upstream.body, { status: 200, headers: jsonHeaders(FIRMS_CACHE) })
}

/** The published firm list, or null when Pages doesn't return one. */
export async function publishedFirms(fetchImpl = fetch) {
  return publishedJson(PAGES_FIRMS_URL, fetchImpl)
}

async function servePublishedJson(request, env, ctx, pagesUrl, fetchImpl) {
  const cache = typeof caches === 'undefined' ? null : caches.default
  if (cache) {
    const hit = await cache.match(request)
    if (hit) return withSecurityHeaders(hit)
  }
  try {
    const fresh = await publishedJson(pagesUrl, fetchImpl)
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

function archivedFirmMap(payload) {
  const map = new Map()
  for (const firm of payload?.firms ?? []) {
    const crd = Number(firm?.crd)
    if (Number.isFinite(crd)) map.set(crd, firm)
  }
  return map
}

async function loadArchivedFirms(request, env, fetchImpl) {
  const archiveUrl = new URL(ARCHIVE_PATH, request.url)
  try {
    const fresh = await fetchImpl(PAGES_ARCHIVE_URL, { redirect: 'follow' })
    if (fresh.ok) return archivedFirmMap(await fresh.json())
  } catch {
    // Fall through to the baked copy.
  }
  const baked = await env.ASSETS.fetch(new Request(archiveUrl, request))
  if (!baked.ok) return new Map()
  try {
    return archivedFirmMap(await baked.json())
  } catch {
    return new Map()
  }
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function fmtUsd(v) {
  if (v == null || Number.isNaN(Number(v))) return '—'
  const n = Number(v)
  if (n >= 1e12) return `$${(n / 1e12).toFixed(1)}T`
  if (n >= 1e9) return n >= 1e10 ? `$${Math.round(n / 1e9)}B` : `$${(n / 1e9).toFixed(1)}B`
  if (n >= 1e6) return n >= 1e7 ? `$${Math.round(n / 1e6)}M` : `$${(n / 1e6).toFixed(1)}M`
  return `$${Math.round(n).toLocaleString('en-US')}`
}

function clip(text, limit = 155) {
  if (text.length <= limit) return text
  const cut = text.slice(0, limit - 1).replace(/\s+\S*$/, '').replace(/[.,;:]+$/, '')
  return `${cut || text.slice(0, limit - 1)}…`
}

function firmName(firm) {
  return firm.business_name || firm.legal_name || `CRD ${firm.crd}`
}

/** Unique crawler HTML for an archived CRD whose prerendered file is missing. */
export function archivedFirmHtml(shell, firm, site = 'https://open-disclosure.com') {
  const name = firmName(firm)
  const loc = firm.city && firm.state ? `${firm.city}, ${firm.state}` : firm.city || firm.state || firm.country
  const ident = loc ? `CRD ${firm.crd}, ${loc}` : `CRD ${firm.crd}`
  const title = `${name} (${ident}): archival AUM & disclosures | Open Disclosure`
  const bits = []
  if (firm.aum_total != null) bits.push(`${fmtUsd(firm.aum_total)} AUM`)
  if (firm.employees_advisory != null) bits.push(`${firm.employees_advisory} advisers`)
  if (firm.disciplinary_flag_count != null) bits.push(`${firm.disciplinary_flag_count} Item 11 yes`)
  const place = firm.state || firm.country
  const description = clip(
    `Archival: ${name} (CRD ${firm.crd}): ${bits.join(', ') || 'Form ADV profile'}.${place ? ` ${place}.` : ''}${
      firm.last_seen ? ` Last listed ${firm.last_seen}.` : ''
    }`,
  )
  const canonical = `${site}/firm/${firm.crd}`
  const summaryBits = [
    `${name} (CRD ${firm.crd}) is not in the current SEC registered-adviser snapshot.`,
  ]
  if (loc) summaryBits.push(`The last-known filing placed the firm in ${loc}.`)
  if (firm.last_seen) summaryBits.push(`This page uses the last-known snapshot from ${firm.last_seen}.`)
  if (firm.aum_total != null) summaryBits.push(`Last-known regulatory AUM is ${fmtUsd(firm.aum_total)}.`)
  if (firm.employees_advisory != null) {
    summaryBits.push(`The filing reports ${firm.employees_advisory} advisory professionals.`)
  }
  if (firm.disciplinary_flag_count != null) {
    summaryBits.push(`Form ADV Item 11 reports ${firm.disciplinary_flag_count} yes answers.`)
  }
  const summary = summaryBits.join(' ')
  const jsonld = JSON.stringify({
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'FinancialService',
        name,
        legalName: firm.legal_name,
        url: canonical,
        identifier: { '@type': 'PropertyValue', propertyID: 'CRD', value: String(firm.crd) },
        sameAs: [`https://adviserinfo.sec.gov/firm/summary/${firm.crd}`],
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Open Disclosure', item: `${site}/` },
          { '@type': 'ListItem', position: 2, name, item: canonical },
        ],
      },
    ],
  })
    .replace(/&/g, '\\u0026')
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')

  let page = shell
  page = page.replace(/<title>.*?<\/title>/s, `<title>${escapeHtml(title)}</title>`)
  page = page.replace(
    /<meta\s+name="description"\s+content="[^"]*"\s*\/>/s,
    `<meta name="description" content="${escapeHtml(description)}" />`,
  )
  page = page.replace(/<link rel="canonical" href="[^"]*"\s*\/>/, `<link rel="canonical" href="${canonical}" />`)
  page = page.replace(/<meta property="og:title" content="[^"]*"\s*\/>/, `<meta property="og:title" content="${escapeHtml(title)}" />`)
  page = page.replace(
    /<meta\s+property="og:description"\s+content="[^"]*"\s*\/>/s,
    `<meta property="og:description" content="${escapeHtml(description)}" />`,
  )
  page = page.replace(/<meta property="og:url" content="[^"]*"\s*\/>/, `<meta property="og:url" content="${canonical}" />`)
  if (page.includes('</head>')) {
    page = page.replace('</head>', `    <script type="application/ld+json">${jsonld}</script>\n  </head>`)
  }
  const body = `<div id="prerender"><main class="shell"><section class="firm-detail"><div class="archive-banner" role="status"><strong>No longer SEC-registered.</strong> This firm is not in the current SEC registered-adviser snapshot. It may have closed, merged, or transitioned to state registration. <a href="https://adviserinfo.sec.gov/firm/summary/${firm.crd}">Check the official record on SEC IAPD</a>.</div><h1>${escapeHtml(name)}</h1><p class="firm-summary">${escapeHtml(summary)}</p><p class="detail-note"><a href="/">Open Disclosure</a> · <a href="/advisers">Advisers by state</a></p></section></main></div>`
  if (page.includes('<div id="root"></div>')) {
    page = page.replace('<div id="root"></div>', `<div id="root"></div>${body}`)
  } else if (page.includes('</body>')) {
    page = page.replace('</body>', `${body}</body>`)
  } else {
    page += body
  }
  return page
}

async function serveFirmPage(request, env, crd, fetchImpl) {
  const response = await env.ASSETS.fetch(request)
  if (response.ok) {
    // Firm HTML is rewritten in place on each deploy, so it must not pick
    // up the immutable cache hashed bundles use.
    return withSecurityHeaders(response)
  }
  const archived = await loadArchivedFirms(request, env, fetchImpl)
  const firm = archived.get(crd)
  if (firm) {
    const shell = await env.ASSETS.fetch(new Request(new URL('/index.html', request.url), request))
    const page = shell.ok ? shell : response
    const html = archivedFirmHtml(await page.text(), firm)
    const out = new Response(html, {
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8' },
    })
    applySecurityHeaders(out.headers)
    return out
  }
  return withSecurityHeaders(response)
}

export default {
  async fetch(request, env, ctx) {
    const { pathname } = new URL(request.url)
    const fetchImpl = (...args) => fetch(...args)
    if (pathname === FIRMS_PATH) return servePublishedJson(request, env, ctx, PAGES_FIRMS_URL, fetchImpl)
    if (pathname === ARCHIVE_PATH) {
      return servePublishedJson(request, env, ctx, PAGES_ARCHIVE_URL, fetchImpl)
    }

    const firmCrd = firmCrdFromPath(pathname)
    if (firmCrd != null) return serveFirmPage(request, env, firmCrd, fetchImpl)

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
