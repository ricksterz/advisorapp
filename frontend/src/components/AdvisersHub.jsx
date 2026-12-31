import { fmtCompactUsd, fmtCount } from '../pulse.js'
import { BASE, firmPath, navigate } from '../router.js'
import { usePageMeta } from '../pageMeta.js'
import { STATE_NAMES, nameOf } from '../firmSeo.js'

function hubMeta(slug, firms) {
  if (!slug) {
    return {
      title: 'Investment advisers by state · Open Disclosure',
      description: `Browse ${fmtCount(firms.length)} SEC-registered investment advisers by principal-office state, from public Form ADV filings.`,
      path: 'advisers',
    }
  }
  const location = slug === 'other' ? 'outside the United States' : STATE_NAMES[slug.toUpperCase()] || slug.toUpperCase()
  const aum = firms.reduce((sum, firm) => sum + (firm.aum_total || 0), 0)
  return {
    title: `${slug === 'other' ? 'Advisers outside the United States' : `Advisers in ${location}`} · Open Disclosure`,
    description: `${fmtCount(firms.length)} SEC-registered advisers in ${location}, with ${fmtCompactUsd(aum)} combined regulatory AUM.`,
    path: `advisers/${slug}`,
  }
}

function grouped(firms) {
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
      firms: list.sort((a, b) => (b.aum_total || 0) - (a.aum_total || 0) || nameOf(a).localeCompare(nameOf(b))),
    }))
    .sort((a, b) => (a.slug === 'other') - (b.slug === 'other') || a.slug.localeCompare(b.slug))
}

export default function AdvisersHub({ slug, allFirms }) {
  const firms = allFirms ?? []
  const hubs = grouped(firms)
  const current = slug ? hubs.find((hub) => hub.slug === slug) : null
  const listed = current?.firms ?? []
  const meta = hubMeta(slug, slug ? listed : firms)
  usePageMeta({
    title: current || !slug ? meta.title : 'Page not found · Open Disclosure',
    description: current || !slug ? meta.description : undefined,
    path: current || !slug ? meta.path : null,
    notFound: Boolean(slug && firms.length && !current),
    active: true,
  })

  if (slug && firms.length && !current) {
    return (
      <section className="page-head">
        <h1>Page not found</h1>
        <p className="page-tagline">No adviser hub exists for that location.</p>
        <a className="back-link" href={`${BASE}advisers`} onClick={(e) => navigate(e, `${BASE}advisers`)}>
          ← Advisers by state
        </a>
      </section>
    )
  }

  if (!slug) {
    return (
      <section className="firm-detail">
        <nav className="prerender-crumbs" aria-label="Breadcrumb">
          <a href={BASE} onClick={(e) => navigate(e, BASE)}>Open Disclosure</a>
          {' · '}
          <span>Advisers by state</span>
        </nav>
        <h1>Investment advisers by state</h1>
        <p className="firm-summary">
          {firms.length ? `${fmtCount(firms.length)} SEC-registered investment advisers` : 'SEC-registered investment advisers'},
          grouped by the principal-office state or country on Form ADV. Each state page links to the firm profiles.
        </p>
        <ul className="hub-list">
          {hubs.map((hub) => (
            <li key={hub.slug}>
              <a href={`${BASE}advisers/${hub.slug}`} onClick={(e) => navigate(e, `${BASE}advisers/${hub.slug}`)}>
                {hub.title}
              </a>
              <span className="detail-note"> {fmtCount(hub.firms.length)} firms</span>
            </li>
          ))}
        </ul>
      </section>
    )
  }

  const location = slug === 'other' ? 'outside the United States' : STATE_NAMES[slug.toUpperCase()] || slug.toUpperCase()
  const aum = listed.reduce((sum, firm) => sum + (firm.aum_total || 0), 0)
  return (
    <section className="firm-detail">
      <nav className="prerender-crumbs" aria-label="Breadcrumb">
        <a href={BASE} onClick={(e) => navigate(e, BASE)}>Open Disclosure</a>
        {' · '}
        <a href={`${BASE}advisers`} onClick={(e) => navigate(e, `${BASE}advisers`)}>Advisers by state</a>
        {' · '}
        <span>{current?.title ?? `Advisers in ${location}`}</span>
      </nav>
      <h1>{current?.title ?? `Advisers in ${location}`}</h1>
      <p className="firm-summary">
        {fmtCount(listed.length)} SEC-registered investment adviser{listed.length === 1 ? '' : 's'} list a principal
        office in {location}. Combined regulatory AUM is {fmtCompactUsd(aum)}. Figures come from public Form ADV filings.
      </p>
      <ul className="hub-list">
        {listed.map((firm) => (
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
