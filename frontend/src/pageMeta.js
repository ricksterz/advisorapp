import { useEffect } from 'react'

const SITE_URL = 'https://open-disclosure.com'

export const NOT_FOUND_TITLE = 'Page not found · Open Disclosure'
export const FIRM_NOT_FOUND_TITLE = 'Firm not found · Open Disclosure'
export const NOT_FOUND_DESCRIPTION =
  'This page is not on Open Disclosure. The address may be mistyped, or the firm may no longer be in the SEC’s registered-adviser snapshot. Archival pages remain available for firms that have left the SEC feed.'

// Mirrors the title and description in frontend/index.html. Client-side
// returns to the homepage (including from a not-found view) set these,
// because the served 404 document deliberately has neither the homepage
// title nor its canonical.
export const HOME_TITLE = 'Open Disclosure — Investment adviser due diligence from SEC filings'
export const HOME_DESCRIPTION =
  'Know who manages your wealth. Independent due diligence on every SEC-registered investment adviser — AUM, clients, fees, conflicts of interest, ownership and disciplinary history — from public Form ADV filings. Free reports, comparisons, fee calculator and watchlist.'

// Title, description and canonical for a tool page, applied on client-side
// navigation. The served HTML already carries the same values
// (etl/gen_static_pages.py, TOOL_PAGES): keep the strings in sync.
//
// notFound: unknown routes and unknown firm CRDs. Title is the caller's
// (it contains "not found"), robots is noindex, and the canonical element
// is removed so the page is not consolidated into the homepage.
//
// A module-level epoch makes the cleanup safe against effect order: a page
// that has already written a newer head is not overwritten by the page
// that just unmounted.

let metaEpoch = 0

function canonicalHref(path) {
  if (path == null || path === '') return `${SITE_URL}/`
  return `${SITE_URL}/${String(path).replace(/^\//, '')}`
}

export function usePageMeta({ title, description, path, notFound = false, active = true }) {
  useEffect(() => {
    if (!active) return undefined
    const epoch = ++metaEpoch

    const prevTitle = document.title
    document.title = title

    const descEl = document.querySelector('meta[name="description"]')
    const prevDesc = descEl?.getAttribute('content') ?? null
    if (description != null && descEl) descEl.setAttribute('content', description)

    const canonical = document.querySelector('link[rel="canonical"]')
    const prevCanonical = canonical?.getAttribute('href') ?? null
    const ogUrl = document.querySelector('meta[property="og:url"]')
    const prevOgUrl = ogUrl?.getAttribute('content') ?? null
    if (notFound) {
      canonical?.remove()
      ogUrl?.remove()
    } else if (path != null) {
      const href = canonicalHref(path)
      const link = canonical ?? document.head.appendChild(document.createElement('link'))
      link.rel = 'canonical'
      link.setAttribute('href', href)
      const og = ogUrl ?? document.head.appendChild(document.createElement('meta'))
      og.setAttribute('property', 'og:url')
      og.setAttribute('content', href)
    }

    const robots = document.querySelector('meta[name="robots"]')
    const prevRobots = robots?.getAttribute('content') ?? null
    const createdRobots = notFound && !robots
    if (notFound) {
      const el = robots ?? document.head.appendChild(document.createElement('meta'))
      el.setAttribute('name', 'robots')
      el.setAttribute('content', 'noindex')
    } else if (robots && prevRobots === 'noindex') {
      robots.remove()
    }

    return () => {
      if (metaEpoch !== epoch) return
      document.title = prevTitle
      if (descEl && prevDesc != null) descEl.setAttribute('content', prevDesc)

      const currentCanonical = document.querySelector('link[rel="canonical"]')
      if (prevCanonical != null) {
        const link = currentCanonical ?? document.head.appendChild(document.createElement('link'))
        link.rel = 'canonical'
        link.setAttribute('href', prevCanonical)
      } else if (notFound || path != null) {
        currentCanonical?.remove()
      }
      const currentOg = document.querySelector('meta[property="og:url"]')
      if (prevOgUrl != null) {
        const el = currentOg ?? document.head.appendChild(document.createElement('meta'))
        el.setAttribute('property', 'og:url')
        el.setAttribute('content', prevOgUrl)
      } else if (notFound || path != null) {
        currentOg?.remove()
      }

      const currentRobots = document.querySelector('meta[name="robots"]')
      if (prevRobots == null) {
        if (createdRobots || notFound) currentRobots?.remove()
      } else if (currentRobots) {
        currentRobots.setAttribute('content', prevRobots)
      } else {
        const el = document.createElement('meta')
        el.setAttribute('name', 'robots')
        el.setAttribute('content', prevRobots)
        document.head.appendChild(el)
      }
    }
  }, [title, description, path, notFound, active])
}
