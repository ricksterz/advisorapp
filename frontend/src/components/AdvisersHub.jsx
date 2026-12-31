import { fmtCompactUsd, fmtCount } from '../pulse.js'
import { BASE, advisersPath, firmPath, navigate } from '../router.js'
import { usePageMeta } from '../pageMeta.js'
import { STATE_NAMES, nameOf } from '../firmSeo.js'

const PAGE_SIZE = 200
const CITY_HUB_MIN = 10
const AUM_BANDS = [
  ['under-250m', 'under $250M', 0, 2.5e8],
  ['250m-1b', '$250M–$1B', 2.5e8, 1e9],
  ['1b-5b', '$1B–$5B', 1e9, 5e9],
  ['5b-25b', '$5B–$25B', 5e9, 2.5e10],
  ['25b-plus', '$25B+', 2.5e10, Infinity],
]

function citySlug(city, state) {
  return `${city}-${state || 'xx'}`.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
}

function ranked(list) {
  return [...list].sort((a, b) => (b.aum_total || 0) - (a.aum_total || 0) || nameOf(a).localeCompare(nameOf(b)))
}

function stateHubs(firms) {
  const bySlug = new Map()
  for (const firm of firms ?? []) {
    const slug = firm.state ? firm.state.toLowerCase() : firm.country ? 'other' : null
    if (!slug) continue
    if (!bySlug.has(slug)) bySlug.set(slug, [])
    bySlug.get(slug).push(firm)
  }
  return [...bySlug.entries()]
    .map(([slug, list]) => ({
      slug,
      title: slug === 'other' ? 'Advisers outside the United States' : `Advisers in ${STATE_NAMES[slug.toUpperCase()] || slug.toUpperCase()}`,
      location: slug === 'other' ? 'outside the United States' : STATE_NAMES[slug.toUpperCase()] || slug.toUpperCase(),
      firms: ranked(list),
    }))
    .sort((a, b) => (a.slug === 'other') - (b.slug === 'other') || a.slug.localeCompare(b.slug))
}

function cityHubs(firms) {
  const bySlug = new Map()
  for (const firm of firms ?? []) {
    if (!firm.city) continue
    const slug = citySlug(firm.city, firm.state)
    if (!bySlug.has(slug)) bySlug.set(slug, [])
    bySlug.get(slug).push(firm)
  }
  return [...bySlug.entries()]
    .filter(([, list]) => list.length >= CITY_HUB_MIN)
    .map(([slug, list]) => ({
      slug: `city/${slug}`,
      title: `Advisers in ${list[0].city}${list[0].state ? `, ${list[0].state}` : ''}`,
      location: list[0].city,
      firms: ranked(list),
    }))
    .sort((a, b) => a.slug.localeCompare(b.slug))
}

function aumHubs(firms) {
  return AUM_BANDS.map(([slug, label, low, high]) => ({
    slug: `aum/${slug}`,
    title: `Advisers with ${label} AUM`,
    location: label,
    kind: 'aum',
    firms: ranked((firms ?? []).filter((firm) => firm.aum_total != null && firm.aum_total >= low && firm.aum_total < high)),
  })).filter((hub) => hub.firms.length)
}

function paginate(list, page) {
  const pages = Math.max(1, Math.ceil(list.length / PAGE_SIZE))
  const current = Math.min(Math.max(page || 1, 1), pages)
  return { pages, current, slice: list.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE) }
}

function HubIndex({ firms, states, cities, bands }) {
  usePageMeta({
    title: 'Investment advisers by state, city and AUM · Open Disclosure',
    description: `Browse ${fmtCount(firms.length)} SEC-registered investment advisers by principal-office state, city and AUM band, from public Form ADV filings.`,
    path: 'advisers',
  })
  const groups = [
    ['By state', states],
    ['By AUM band', bands],
    ['By city', cities],
  ]
  return (
    <section className="firm-detail">
      <nav className="prerender-crumbs" aria-label="Breadcrumb">
        <a href={BASE} onClick={(e) => navigate(e, BASE)}>Open Disclosure</a>
        {' · '}
        <span>Advisers</span>
      </nav>
      <h1>Investment advisers by state, city and AUM</h1>
      <p className="firm-summary">
        {firms.length ? `${fmtCount(firms.length)} SEC-registered investment advisers` : 'SEC-registered investment advisers'},
        grouped by principal-office state or country, by city where enough firms share one, and by regulatory AUM band.
      </p>
      {groups.map(([heading, hubs]) => hubs.length > 0 && (
        <div key={heading}>
          <h2>{heading}</h2>
          <ul className="hub-list">
            {hubs.map((hub) => (
              <li key={hub.slug}>
                <a href={advisersPath(hub.slug)} onClick={(e) => navigate(e, advisersPath(hub.slug))}>
                  {hub.title}
                </a>
                <span className="detail-note"> {fmtCount(hub.firms.length)} firms</span>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  )
}

export default function AdvisersHub({ slug, page = 1, allFirms }) {
  const firms = allFirms ?? []
  const states = stateHubs(firms)
  const cities = cityHubs(firms)
  const bands = aumHubs(firms)
  const current = slug ? [...states, ...cities, ...bands].find((hub) => hub.slug === slug) : null

  if (!slug) return <HubIndex firms={firms} states={states} cities={cities} bands={bands} />

  const missing = Boolean(firms.length && !current)
  usePageMeta({
    title: missing ? 'Page not found · Open Disclosure' : `${current?.title ?? 'Advisers'} · Open Disclosure`,
    description: current
      ? `${fmtCount(current.firms.length)} SEC-registered advisers in this hub.`
      : undefined,
    path: current ? `advisers/${current.slug}` : null,
    notFound: missing,
    active: true,
  })

  if (missing) {
    return (
      <section className="page-head">
        <h1>Page not found</h1>
        <p className="page-tagline">No adviser hub exists for that location.</p>
        <a className="back-link" href={advisersPath()} onClick={(e) => navigate(e, advisersPath())}>
          ← Advisers
        </a>
      </section>
    )
  }

  const listed = current?.firms ?? []
  const { pages, current: currentPage, slice } = paginate(listed, page)
  const aum = listed.reduce((sum, firm) => sum + (firm.aum_total || 0), 0)
  return (
    <section className="firm-detail">
      <nav className="prerender-crumbs" aria-label="Breadcrumb">
        <a href={BASE} onClick={(e) => navigate(e, BASE)}>Open Disclosure</a>
        {' · '}
        <a href={advisersPath()} onClick={(e) => navigate(e, advisersPath())}>Advisers</a>
        {' · '}
        <span>{current?.title ?? 'Advisers'}</span>
      </nav>
      <h1>{currentPage > 1 ? `${current?.title} · page ${currentPage}` : current?.title}</h1>
      <p className="firm-summary">
        {fmtCount(listed.length)} SEC-registered investment adviser{listed.length === 1 ? '' : 's'}
        {current?.kind === 'aum' ? ` report ${current.location} in regulatory AUM.` : ` list a principal office in ${current?.location}.`}
        {' '}Combined regulatory AUM is {fmtCompactUsd(aum)}. Figures come from public Form ADV filings.
      </p>
      {pages > 1 && (
        <p className="detail-note">
          {Array.from({ length: pages }, (_, i) => i + 1).map((n) => (
            <span key={n}>
              {n > 1 ? ' · ' : ''}
              {n === currentPage ? (
                `Page ${n}`
              ) : (
                <a href={advisersPath(slug, n)} onClick={(e) => navigate(e, advisersPath(slug, n))}>
                  Page {n}
                </a>
              )}
            </span>
          ))}
        </p>
      )}
      <ul className="hub-list">
        {slice.map((firm) => (
          <li key={firm.crd}>
            <a href={firmPath(firm.crd)} onClick={(e) => navigate(e, firmPath(firm.crd))}>
              {nameOf(firm)}
            </a>
            <span className="detail-note">
              {' '}
              CRD {firm.crd}
              {firm.aum_total != null ? ` · ${fmtCompactUsd(firm.aum_total)}` : ''}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}
