import { lazy, Suspense, useEffect, useMemo, useState } from 'react'

import { computeRankings, normalizedWeights } from './benchmarking/engine.js'
import { FACTOR_BY_ID, staffOf } from './benchmarking/factors.js'
import { RISK_PARAM_DEFAULTS } from './benchmarking/screens.js'
import { DIMENSION_ORDER, MIN_COHORT_SIZE } from './benchmarking/cohort.js'
import { PRESETS, defaultConfig } from './benchmarking/presets.js'
import { configFromLocation, urlForConfig } from './benchmarking/url.js'
import MethodologyPanel from './components/MethodologyPanel.jsx'
import FirmDetail, { websiteHost } from './components/FirmDetail.jsx'
import AdvisersHub from './components/AdvisersHub.jsx'
import DealPatternsSection from './components/DealPatternsSection.jsx'
import PulsePage from './components/PulsePage.jsx'
import GrowthLeaders from './components/GrowthLeaders.jsx'
import FirmSearch from './components/FirmSearch.jsx'
import LegalPage from './components/LegalPage.jsx'
import SiteFooter from './components/SiteFooter.jsx'
// The tools beyond the firm list and profiles load on first use, so the
// homepage and firm pages — where almost every visit lands — don't pay for them.
const IntelligenceReport = lazy(() => import('./components/IntelligenceReport.jsx'))
const DiligencePage = lazy(() => import('./components/DiligencePage.jsx'))
const WatchlistPage = lazy(() => import('./components/WatchlistPage.jsx'))
const FeeCalculator = lazy(() => import('./components/FeeCalculator.jsx'))
const BenchmarkPage = lazy(() => import('./components/BenchmarkPage.jsx'))
const ComparePage = lazy(() => import('./components/ComparePage.jsx'))
import WatchButton from './components/WatchButton.jsx'
import { useWatchlist } from './watchlist.js'
import {
  DrilldownAdvisers,
  DrilldownAssets,
  DrilldownCapitalFormation,
  DrilldownDisclosures,
  DrilldownPrivateFunds,
  DrilldownServiceProviders,
} from './components/PulseDrilldowns.jsx'
import { BASE, advisersPath, benchmarkPath, comparePath, feesPath, firmPath, legalPath, navigate, pulsePath, useRoute, watchlistPath } from './router.js'
import { resolveFirm } from './archivedFirms.js'
import { HOME_DESCRIPTION, HOME_TITLE, NOT_FOUND_DESCRIPTION, NOT_FOUND_TITLE, usePageMeta } from './pageMeta.js'
import { readTheme, writeTheme } from './theme.js'
import { fmtCount } from './pulse.js'
import { DEAL_FLAG_DEFS, useAllDealFlags } from './dealFlags.js'
import { bioCount, useAdvisorBioCounts } from './advisorBios.js'
import { useAdvisorCounts } from './advisors.js'
import { useDisclosureIndex } from './disclosures.js'
import { computeDealPatterns } from './dealPatterns.js'
import { resolveWebsite, useWebsiteOverrides } from './websiteOverrides.js'
import { SORT_DEFS, makeComparator } from './firmSort.js'
import {
  FUND_TYPE_LABELS,
  SEGMENT_BY_ID,
  SEGMENTS,
  firmSegment,
  hasBrokerDealerTies,
  isFamilyOfficeStyle,
  useFundTypes,
} from './segments.js'
import FirmFavicon from './components/FirmFavicon.jsx'

const compactUsd = (v) => {
  if (v == null || Number.isNaN(v)) return '—'
  if (v >= 1e12) return `$${(v / 1e12).toFixed(v >= 1e13 ? 0 : 1)}T`
  if (v >= 1e9) return `$${(v / 1e9).toFixed(v >= 1e10 ? 0 : 1)}B`
  if (v >= 1e6) return `$${(v / 1e6).toFixed(v >= 1e7 ? 0 : 1)}M`
  return `$${Math.round(v).toLocaleString()}`
}

const iapdUrl = (crd) => `https://adviserinfo.sec.gov/firm/summary/${crd}`

const AUM_PRESETS = [
  { label: 'Any AUM', min: 0 },
  { label: '≥ $100M', min: 1e8 },
  { label: '≥ $1B', min: 1e9 },
  { label: '≥ $10B', min: 1e10 },
  { label: '≥ $100B', min: 1e11 },
]


const PAGE = 25

// Third-party rankings and research the methodology is benchmarked against.
const SOURCES = [
  { name: 'Barron’s Top Advisors', url: 'https://www.barrons.com/report/top-financial-advisors' },
  { name: 'CNBC FA 100', url: 'https://www.cnbc.com/fa-100/' },
  { name: 'Forbes / SHOOK Top Wealth Advisors', url: 'https://www.forbes.com/top-wealth-advisors/' },
  { name: 'UBS Global Family Office Report', url: 'https://www.ubs.com/global/en/family-office-uhnw.html' },
  { name: 'Visual Capitalist — wealth management', url: 'https://www.visualcapitalist.com/' },
]

function useTheme() {
  const [theme, setTheme] = useState(() => readTheme())
  useEffect(() => {
    document.documentElement.dataset.theme = theme
    writeTheme(theme)
  }, [theme])
  return [theme, setTheme]
}

// Screen/cohort summaries for the rank-card subtitles and methodology prose.
function topScreenSummary(config) {
  const parts = [
    config.top.maxDisclosures === 0
      ? 'Clean record required'
      : `≤ ${config.top.maxDisclosures} Item 11 yes answer${config.top.maxDisclosures === 1 ? '' : 's'}`,
    `≥ ${compactUsd(config.top.minAum)} AUM`,
    `≥ ${config.top.minStaff} advisory professional${config.top.minStaff === 1 ? '' : 's'}`,
  ]
  return parts.join(' · ')
}

function cohortSummary(config) {
  const dims = DIMENSION_ORDER.filter((d) => config.cohorts[d.id]).map((d) => d.label)
  return dims.length ? `peers grouped by ${dims.join(' × ')}` : null
}

function weightSummary(config) {
  const weights = normalizedWeights(config.weights)
  return Object.entries(weights)
    .sort(([, a], [, b]) => b - a)
    .map(([id, w]) => `${Math.round(w * 100)}% ${FACTOR_BY_ID[id].label.toLowerCase()}`)
    .join(', ')
}

function StatTile({ label, value, sub }) {
  return (
    <div className="tile">
      <div className="label">{label}</div>
      <div className="value">{value}</div>
      {sub && <div className="sub">{sub}</div>}
    </div>
  )
}

function DiscretionaryMeter({ firm }) {
  const total = firm.aum_total
  if (!total) return <span className="flag-none">—</span>
  const share = Math.max(0, Math.min(1, (firm.aum_discretionary ?? 0) / total))
  return (
    <span className="meter" title="Discretionary share of regulatory AUM">
      <span className="track">
        <span className="fill" style={{ width: `${share * 100}%` }} />
      </span>
      <span className="pct">{Math.round(share * 100)}%</span>
    </span>
  )
}

function SortHeader({ id, children, sortField, sortDir, onSort, className }) {
  const active = sortField === id
  return (
    <th className={className} aria-sort={active ? (sortDir === 'asc' ? 'ascending' : 'descending') : undefined}>
      <button type="button" onClick={() => onSort(id)}>
        {children}
        {active && <span className="arrow" aria-hidden="true">{sortDir === 'asc' ? '▲' : '▼'}</span>}
      </button>
    </th>
  )
}

// Firm-name cell for the dense table: a favicon (when the resolved website
// has one), the firm name, CRD, and the resolved website link. Pulled out to
// its own component so `site`/`host` are computed once and shared between
// the icon and the link below, instead of resolving the website twice per
// row.
//
// The icon comes from a public favicon proxy against whichever host the site
// resolves to today (etl/website_check.py) — there's no local logo store to
// keep in sync with 17K firms' branding. Which proxy, or none, is decided at
// refresh time (etl/favicons.py), because both send their "no icon"
// placeholder as a valid image a browser renders.
function FirmNameCell({ firm, siteOverrides, snapshot }) {
  const site = resolveWebsite(siteOverrides, firm.crd, firm.website_url)
  const host = site.url ? websiteHost(site.url) : null
  const segment = firmSegment(firm)
  return (
    <>
      <div className="firm-name">
        <FirmFavicon host={host} className="firm-favicon" />
        <a className="firm-link" href={firmPath(firm.crd)} onClick={(e) => navigate(e, firmPath(firm.crd))}>
          {firm.business_name || firm.legal_name}
        </a>
        <WatchButton firm={firm} snapshotDate={snapshot} compact />
      </div>
      <div className="firm-sub">
        <a className="crd-link" href={iapdUrl(firm.crd)} target="_blank" rel="noreferrer">
          CRD {firm.crd}
        </a>
        {segment && <span className="firm-segment"> · {SEGMENT_BY_ID[segment].label}</span>}
      </div>
      {host && (
        <div className="firm-sub firm-site">
          <a
            className="crd-link"
            href={site.url}
            target="_blank"
            rel="noreferrer"
            title={site.redirected && site.filed ? `Filed as ${site.filed}` : undefined}
          >
            {host} ↗
          </a>
        </div>
      )}
    </>
  )
}

// Same favicon treatment as the dense table's FirmNameCell and the firm
// detail page's title row — every place a firm's name renders should carry
// the same icon, resolved from the same website-overrides source, or a
// missing favicon on one surface reads as broken rather than simply absent.
function FirmLink({ firm, siteOverrides, snapshot }) {
  const path = firmPath(firm.crd)
  const site = resolveWebsite(siteOverrides, firm.crd, firm.website_url)
  const host = site.url ? websiteHost(site.url) : null
  return (
    <span className="rank-firm-name">
      <FirmFavicon host={host} className="rank-favicon" />
      <a className="firm-link" href={path} onClick={(e) => navigate(e, path)}>
        {firm.business_name || firm.legal_name}
      </a>
      {snapshot !== undefined && <WatchButton firm={firm} snapshotDate={snapshot} compact />}
    </span>
  )
}

// Compact per-row indicator for the deal-structuring flags (etl/brochures.py
// scan of Part 2A brochures) — "…" while the shared file is still loading,
// "—" for a firm that was never scanned, otherwise one chip per active flag.
function DealFlagsCell({ crd, data }) {
  if (data === undefined) return <span className="flag-none">…</span>
  const flags = data?.firms?.[String(crd)]
  const active = flags ? DEAL_FLAG_DEFS.filter((d) => flags[d.id]) : []
  if (!active.length) return <span className="flag-none">—</span>
  return (
    <span className="deal-flag-chips">
      {active.map((d) => (
        <span key={d.id} className="deal-flag-mini" title={d.description}>
          {d.label}
        </span>
      ))}
    </span>
  )
}

// Compact per-row indicator for advisor bios (etl/advisor_bios.py scan of
// Part 2B brochure supplements) — "…" while the shared file is still
// loading, "—" for a firm with none on file, otherwise the person count.
// Same "…"/"—" convention as DealFlagsCell so a scanning-in-progress row
// never looks identical to a confirmed-empty one.
function AdvisorBiosCell({ crd, data }) {
  if (data === undefined) return <span className="flag-none">…</span>
  const count = bioCount(data, crd)
  if (!count) return <span className="flag-none">—</span>
  return (
    <span className="deal-flag-mini" title={`${count} advisor bio${count === 1 ? '' : 's'} on file`}>
      {count}
    </span>
  )
}

function RankCard({ title, sub, children }) {
  return (
    <div className="rank-card">
      <div className="rank-head">
        <h3>{title}</h3>
        <p>{sub}</p>
      </div>
      {children}
    </div>
  )
}

function NotFound() {
  usePageMeta({ title: NOT_FOUND_TITLE, description: NOT_FOUND_DESCRIPTION, notFound: true })
  return (
    <section className="page-head">
      <h1>Page not found</h1>
      <p className="page-tagline">
        This address isn’t a page on Open Disclosure. It may be mistyped, or the firm may no longer be in the
        SEC’s registered-adviser snapshot.
      </p>
      <a className="back-link" href={BASE} onClick={(e) => navigate(e, BASE)}>
        ← All firms
      </a>
    </section>
  )
}

const PULSE_TITLES = {
  '': 'Industry Pulse',
  advisers: 'Adviser counts & growth — Industry Pulse',
  assets: 'Assets & AUM bands — Industry Pulse',
  'private-funds': 'Private funds — Industry Pulse',
  disclosures: 'Disclosures — Industry Pulse',
  'capital-formation': 'Capital formation — Industry Pulse',
  'service-providers': 'Service providers — Industry Pulse',
  growth: 'Fastest-growing advisers — Industry Pulse',
}

export default function App() {
  const [theme, setTheme] = useTheme()
  const { firmCrd, firmView, pulse, compare, legal, page, benchmarkCrd, advisers, advisersPage, notFound } = useRoute()
  const watchlist = useWatchlist()
  const watchCount = Object.keys(watchlist.firms).length

  const pulseLabel = PULSE_TITLES[pulse] ?? PULSE_TITLES['']
  usePageMeta({
    title: `${pulseLabel} · Open Disclosure`,
    description: `${pulseLabel}: industry-wide statistics for SEC-registered investment advisers, reconstructed from public Form ADV filings.`,
    path: pulse ? `pulse/${pulse}` : 'pulse',
    active: pulse != null,
  })
  const [data, setData] = useState(null)
  const [archivedData, setArchivedData] = useState(null)
  const [error, setError] = useState(null)
  const [query, setQuery] = useState('')
  const [minAum, setMinAum] = useState(0)
  const [perfOnly, setPerfOnly] = useState(false)
  const [flaggedOnly, setFlaggedOnly] = useState(false)
  const [bioOnly, setBioOnly] = useState(false)
  const [familyOfficeOnly, setFamilyOfficeOnly] = useState(false)
  const [brokerDealerOnly, setBrokerDealerOnly] = useState(false)
  const [segmentFilter, setSegmentFilter] = useState('')
  const [fundTypeFilter, setFundTypeFilter] = useState('')
  const [dealFilters, setDealFilters] = useState({})
  const [filtersOpen, setFiltersOpen] = useState(false)
  // The phone filter sheet: hold the page still behind it and let Escape
  // close it. On wider screens the sheet is just the inline filter row.
  useEffect(() => {
    if (!filtersOpen) return undefined
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = (e) => { if (e.key === 'Escape') setFiltersOpen(false) }
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = prev
      window.removeEventListener('keydown', onKey)
    }
  }, [filtersOpen])
  const [sortField, setSortField] = useState('aum')
  const [sortDir, setSortDir] = useState(SORT_DEFS.aum.defaultDir)
  // A second click on the active header reverses it; clicking a different
  // header switches to that column at its own natural default direction.
  const handleSort = (id) => {
    if (id === sortField) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))
    } else {
      setSortField(id)
      setSortDir(SORT_DEFS[id].defaultDir)
    }
  }
  const [limit, setLimit] = useState(PAGE)
  // Methodology config: seeded from the ?m= URL param so a shared link
  // reproduces the exact same ranking view on a cold load.
  const [config, setConfig] = useState(() => configFromLocation() ?? defaultConfig())

  useEffect(() => {
    // Keep the address bar shareable/bookmarkable without polluting history.
    window.history.replaceState(null, '', urlForConfig(config))
  }, [config])

  useEffect(() => {
    // Static snapshot exported by the ETL; all filtering happens client-side.
    fetch(`${import.meta.env.BASE_URL}firms.json`)
      .then((r) => (r.ok ? r.json() : Promise.reject(`failed to load firms.json (${r.status})`)))
      .then(setData)
      .catch((e) => setError(String(e)))
  }, [])

  useEffect(() => {
    if (firmCrd == null) return undefined
    let alive = true
    fetch(`${import.meta.env.BASE_URL}archived_firms.json`)
      .then((r) => (r.ok ? r.json() : { firms: [] }))
      .then((payload) => {
        if (alive) setArchivedData(payload)
      })
      .catch(() => {
        if (alive) setArchivedData({ firms: [] })
      })
    return () => {
      alive = false
    }
  }, [firmCrd])

  // Firm pages are served with a summary of the firm already in the HTML
  // (etl/firm_prerender.py), beside the React root. It stands in while the
  // data loads, then goes once the full page can render; if the data never
  // loads, it stays as the page.
  const [prerendered] = useState(() => document.getElementById('prerender') != null)

  // Deal-structuring flags (etl/brochures.py) — a separate committed file,
  // since the brochure corpus that produces it can't be built in CI.
  const onHome = !notFound && firmCrd == null && pulse == null && compare == null && !legal && page == null && advisers == null
  usePageMeta({
    title: HOME_TITLE,
    description: HOME_DESCRIPTION,
    path: '',
    active: onHome,
  })
  const onList = onHome
  const dealFlagsData = useAllDealFlags(onList)

  // Advisor bios (etl/advisor_bios.py) — same reasoning, same pattern. Only
  // ~12% of firms have any bios on file, so a filter/column here is what
  // actually lets someone find one instead of guessing at random firms.
  const advisorBiosData = useAdvisorBioCounts(onList)
  const fundTypes = useFundTypes()
  const siteOverrides = useWebsiteOverrides()

  const stats = useMemo(() => {
    if (!data) return null
    const aums = data.firms.map((f) => f.aum_total).filter((v) => v > 0).sort((a, b) => a - b)
    const totalAum = aums.reduce((s, v) => s + v, 0)
    const median = aums.length ? aums[Math.floor(aums.length / 2)] : null
    // Concentration beats a gross aggregate as a headline: summed regulatory
    // AUM double-counts fund complexes and sub-advised assets (see About).
    const billionAum = aums.filter((v) => v >= 1e9)
    const billionShare = totalAum ? billionAum.reduce((s, v) => s + v, 0) / totalAum : 0
    const perfShare = data.firms.filter((f) => f.fee_performance_based).length / data.firms.length
    // A single Item 11 disclosure is common enough (~12% of firms) that it
    // reads as noise rather than signal; a repeated pattern is the more
    // meaningful headline number.
    const flagged = data.firms.filter((f) => f.disciplinary_flag_count > 3).length
    // Item 1.F's country, not just state: state is US-only on the form, so a
    // firm with a country on file but no state is headquartered abroad. Firms
    // with neither (no address on file at all) are excluded from the share
    // rather than folded into either side.
    const withCountry = data.firms.filter((f) => f.country)
    const intlFirms = withCountry.filter((f) => f.country !== 'United States')
    const intlShare = withCountry.length ? intlFirms.length / withCountry.length : null
    const countryCounts = new Map()
    for (const f of intlFirms) countryCounts.set(f.country, (countryCounts.get(f.country) ?? 0) + 1)
    const topCountry = [...countryCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null
    return {
      median,
      billionCount: billionAum.length,
      billionShare,
      perfShare,
      flagged,
      intlCount: intlFirms.length,
      intlShare,
      topCountry,
    }
  }, [data])

  const advisorCounts = useAdvisorCounts(onList)
  const disclosureIndex = useDisclosureIndex(onList)
  const rankings = useMemo(
    () =>
      data
        ? computeRankings(data.firms, config, {
            advisorCounts: advisorCounts?.firms,
            disclosureIndex: disclosureIndex ?? null,
          })
        : null,
    [data, config, advisorCounts, disclosureIndex],
  )
  const outliersLoading =
    (advisorCounts === undefined && config.risk.points.advisorDisclosures > 0) ||
    (disclosureIndex === undefined && config.risk.points.recentFirmDisclosures > 0)
  // Side by side, two lists of the same length share a height: the shorter
  // card's rows grow to match rather than leaving a gap below it.
  const evenLists =
    !!rankings && !outliersLoading && rankings.top.length > 0 && rankings.top.length === rankings.atRisk.length

  const dealPatterns = useMemo(
    () => (data ? computeDealPatterns(data.firms, dealFlagsData, DEAL_FLAG_DEFS) : null),
    [data, dealFlagsData],
  )

  const activeDealFilters = useMemo(
    () => DEAL_FLAG_DEFS.filter((d) => dealFilters[d.id]),
    [dealFilters],
  )

  const firms = useMemo(() => {
    if (!data) return []
    const q = query.trim().toLowerCase()
    return data.firms
      .filter((f) => {
        if (minAum && (f.aum_total ?? 0) < minAum) return false
        if (perfOnly && !f.fee_performance_based) return false
        if (flaggedOnly && !(f.disciplinary_flag_count > 0)) return false
        if (bioOnly && !(bioCount(advisorBiosData, f.crd) > 0)) return false
        if (familyOfficeOnly && !isFamilyOfficeStyle(f)) return false
        if (brokerDealerOnly && !hasBrokerDealerTies(f)) return false
        if (segmentFilter && firmSegment(f) !== segmentFilter) return false
        if (fundTypeFilter && fundTypes?.firms?.[String(f.crd)] !== fundTypeFilter) return false
        if (activeDealFilters.length) {
          const flags = dealFlagsData?.firms?.[String(f.crd)]
          if (!flags || !activeDealFilters.every((d) => flags[d.id])) return false
        }
        if (!q) return true
        return (
          (f.legal_name || '').toLowerCase().includes(q) ||
          (f.business_name || '').toLowerCase().includes(q) ||
          String(f.crd).startsWith(q)
        )
      })
      .sort(makeComparator(sortField, sortDir, { dealFlagsData, advisorBiosData }))
  }, [
    data,
    query,
    minAum,
    perfOnly,
    flaggedOnly,
    bioOnly,
    familyOfficeOnly,
    brokerDealerOnly,
    segmentFilter,
    fundTypeFilter,
    fundTypes,
    sortField,
    sortDir,
    activeDealFilters,
    dealFlagsData,
    advisorBiosData,
  ])

  const activeFilterCount =
    (minAum > 0) + !!segmentFilter + !!fundTypeFilter + perfOnly + flaggedOnly + bioOnly +
    familyOfficeOnly + brokerDealerOnly + Object.values(dealFilters).filter(Boolean).length

  const clearFilters = () => {
    setMinAum(0)
    setSegmentFilter('')
    setFundTypeFilter('')
    setPerfOnly(false)
    setFlaggedOnly(false)
    setBioOnly(false)
    setFamilyOfficeOnly(false)
    setBrokerDealerOnly(false)
    setDealFilters({})
    resetPage()
  }

  const navItems = [
    { id: 'pulse', label: 'Pulse', href: pulsePath(), active: pulse != null },
    { id: 'compare', label: 'Compare', href: comparePath(), active: compare != null },
    { id: 'fees', label: 'Fees', href: feesPath(), active: page === 'fees' },
    { id: 'benchmark', label: 'Benchmark', href: benchmarkPath(), active: page === 'benchmark' },
    { id: 'watchlist', label: 'Watchlist', href: watchlistPath(), active: page === 'watchlist', count: watchCount },
  ]

  const snapshot = data?.generated_at?.slice(0, 10)
  const resolvedFirm = firmCrd != null ? resolveFirm(data?.firms, archivedData, firmCrd) : { firm: undefined, archived: false }
  const firmReady = !!data && (firmCrd == null || !!resolvedFirm.firm || archivedData != null)
  useEffect(() => {
    // Keep the archival prerender until the archive file has loaded, or a
    // delisted CRD would flash "firm not found" after firms.json arrives.
    if (firmCrd != null ? firmReady : data) document.getElementById('prerender')?.remove()
  }, [data, firmCrd, firmReady])
  const visible = firms.slice(0, limit)
  const resetPage = () => setLimit(PAGE)

  return (
    <>
      <header className="topbar">
        <a className="brand" href={BASE} onClick={(e) => navigate(e, BASE)} aria-label="Open Disclosure home">
          <img className="brand-mark" src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" />
          Open Disclosure
        </a>
        {/* The homepage has its own, larger search box. */}
        {!onList && (
          <FirmSearch
            firms={data?.firms}
            className="header-search"
            shortcut
            advisors
            label="Search firms and advisors"
            placeholder="Search firms or advisors"
          />
        )}
        <span className="spacer" />
        <nav className="topnav" aria-label="Main">
          {navItems.map((item) => (
            <a
              key={item.id}
              className={`topbar-link${item.active ? ' active' : ''}`}
              href={item.href}
              aria-current={item.active ? 'page' : undefined}
              onClick={(e) => navigate(e, item.href)}
            >
              {item.label}
              {item.count > 0 && <span className="nav-count" aria-label={`${item.count} followed`}>{item.count}</span>}
            </a>
          ))}
        </nav>
        {data && <span className="snapshot">SEC Form ADV · snapshot {data.generated_at.slice(0, 10)}</span>}
        <button
          type="button"
          className="icon-btn"
          onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
          aria-label="Toggle color theme"
        >
          {theme === 'dark' ? '☀' : '☾'}
        </button>
      </header>

      <Suspense fallback={<main className="shell"><div className="state">Loading…</div></main>}>
      {legal ? (
        <main className="shell">
          <LegalPage />
        </main>
      ) : page === 'watchlist' ? (
        <main className="shell">
          {error && <div className="state error">{error}</div>}
          <WatchlistPage allFirms={data?.firms} snapshot={snapshot} />
        </main>
      ) : page === 'fees' ? (
        <main className="shell">
          <FeeCalculator allFirms={data?.firms} />
        </main>
      ) : page === 'benchmark' ? (
        <main className="shell">
          {error && <div className="state error">{error}</div>}
          <BenchmarkPage allFirms={data?.firms} crd={benchmarkCrd} />
        </main>
      ) : compare != null ? (
        <main className="shell">
          {error && <div className="state error">{error}</div>}
          <ComparePage crds={compare} allFirms={data?.firms} snapshot={snapshot} />
        </main>
      ) : advisers != null ? (
        <main className="shell">
          {error && <div className="state error">{error}</div>}
          <AdvisersHub slug={advisers || null} page={advisersPage} allFirms={data?.firms} />
        </main>
      ) : firmCrd != null ? (
        <main className="shell">
          {error && <div className="state error">{error}</div>}
          {!error && !firmReady && !prerendered && <div className="state">Loading firm data…</div>}
          {firmReady &&
            (firmView === 'report' ? (
              <IntelligenceReport
                key={firmCrd}
                firm={resolvedFirm.firm}
                crd={firmCrd}
                allFirms={data.firms}
                snapshot={snapshot}
                archived={resolvedFirm.archived}
              />
            ) : firmView === 'diligence' ? (
              <DiligencePage
                key={firmCrd}
                firm={resolvedFirm.firm}
                crd={firmCrd}
                allFirms={data.firms}
                snapshot={snapshot}
                archived={resolvedFirm.archived}
              />
            ) : (
              <FirmDetail
                firm={resolvedFirm.firm}
                crd={firmCrd}
                allFirms={data.firms}
                snapshot={snapshot}
                archived={resolvedFirm.archived}
              />
            ))}
        </main>
      ) : pulse != null ? (
        <main className="shell">
          {pulse === 'advisers' ? (
            <DrilldownAdvisers />
          ) : pulse === 'assets' ? (
            <DrilldownAssets />
          ) : pulse === 'private-funds' ? (
            <DrilldownPrivateFunds firms={data?.firms} />
          ) : pulse === 'disclosures' ? (
            <DrilldownDisclosures />
          ) : pulse === 'capital-formation' ? (
            <DrilldownCapitalFormation />
          ) : pulse === 'growth' ? (
            <GrowthLeaders firms={data?.firms} />
          ) : pulse === 'service-providers' ? (
            <DrilldownServiceProviders />
          ) : (
            <PulsePage firms={data?.firms} />
          )}
        </main>
      ) : notFound ? (
        <main className="shell">
          <NotFound />
        </main>
      ) : (
      <>
      <main className="shell">
        {/* Intro, audience cards and headline stats share one grid: on a
            laptop the stats fill the space beside the intro; narrower
            screens stack them in source order below the cards. */}
        <div className="home-top">
        <section className="page-head hero" id="find">
          <p className="hero-kicker">Independent adviser intelligence · from the public record</p>
          <h1>Know who manages your wealth.</h1>
          <p className="page-tagline hero-tagline">
            Due diligence on every SEC-registered investment adviser: assets, clients, compensation,
            conflicts of interest, ownership and regulatory history, from their own Form ADV filings.
            No paywall, no sponsored rankings and no account.
          </p>
          <FirmSearch
            firms={data?.firms}
            className="hero-search"
            advisors
            placeholder="Firm or advisor name, or a firm’s CRD"
            label="Find a firm or advisor"
          />
          <p className="hero-proof">
            {data ? `${fmtCount(data.count)} firms` : 'Every registered firm'} · SEC Form ADV snapshot{' '}
            {snapshot ?? '—'} · every figure linked to its source
            {' · '}
            <a href={advisersPath()} onClick={(e) => navigate(e, advisersPath())}>
              Browse advisers by state
            </a>
          </p>
        </section>

        <nav className="pathways" aria-label="What you can do">
          <div className="pathway-group">
            <h2 className="pathway-audience">For investors, families and family offices</h2>
            <div className="pathway-grid">
              <a data-track="select_pathway" data-track-pathway="evaluate" className="pathway" href="#find" onClick={(e) => { e.preventDefault(); document.querySelector('.hero-search input')?.focus() }}>
                <span className="pathway-title">Evaluate an advisor</span>
                <span className="pathway-sub">Profile, Intelligence Report and firm-specific due-diligence questions for any firm.</span>
              </a>
              <a data-track="select_pathway" data-track-pathway="compare" className="pathway" href={comparePath()} onClick={(e) => navigate(e, comparePath())}>
                <span className="pathway-title">Compare firms</span>
                <span className="pathway-sub">Up to four side by side, with peer positions, conflicts and the differences that matter.</span>
              </a>
              <a data-track="select_pathway" data-track-pathway="fees" className="pathway" href={feesPath()} onClick={(e) => navigate(e, feesPath())}>
                <span className="pathway-title">Benchmark fees</span>
                <span className="pathway-sub">What a fee schedule costs at $1M to $100M+, and over 20 years.</span>
              </a>
              <a data-track="select_pathway" data-track-pathway="watchlist" className="pathway" href={watchlistPath()} onClick={(e) => navigate(e, watchlistPath())}>
                <span className="pathway-title">Monitor advisors{watchCount > 0 ? ` (${watchCount})` : ''}</span>
                <span className="pathway-sub">Follow firms and see material changes in their filings, with private notes.</span>
              </a>
            </div>
          </div>
          <div className="pathway-group">
            <h2 className="pathway-audience">For advisors and RIA executives</h2>
            <div className="pathway-grid">
              <a data-track="select_pathway" data-track-pathway="benchmark" className="pathway" href={benchmarkPath()} onClick={(e) => navigate(e, benchmarkPath())}>
                <span className="pathway-title">Benchmark my firm</span>
                <span className="pathway-sub">Growth, staffing, productivity and client mix against a peer group you define.</span>
              </a>
              <a data-track="select_pathway" data-track-pathway="pulse" className="pathway" href={pulsePath()} onClick={(e) => navigate(e, pulsePath())}>
                <span className="pathway-title">Industry intelligence</span>
                <span className="pathway-sub">Quarterly statistics on registrations, assets, private funds and disclosures.</span>
              </a>
              <a data-track="select_pathway" data-track-pathway="growth" className="pathway" href={pulsePath('growth')} onClick={(e) => navigate(e, pulsePath('growth'))}>
                <span className="pathway-title">Fastest-growing firms</span>
                <span className="pathway-sub">AUM growth leaders by business model, over 3, 5 and 10 years.</span>
              </a>
            </div>
          </div>
        </nav>

        {stats && (
          <section className="tiles hero-tiles" aria-label="Industry totals">
            <StatTile label="Firms tracked" value={fmtCount(data.count)} sub="SEC-registered advisers" />
            <StatTile
              label="Firms managing ≥ $1B"
              value={fmtCount(stats.billionCount)}
              sub={`hold ${Math.round(stats.billionShare * 100)}% of reported AUM`}
            />
            <StatTile label="Median firm AUM" value={compactUsd(stats.median)} sub="half of firms manage less" />
            <StatTile
              label="Performance-based fees"
              value={`${Math.round(stats.perfShare * 100)}%`}
              sub="of firms charge them"
            />
            <StatTile
              label="Item 11 yes answers"
              value={fmtCount(stats.flagged)}
              sub="firms with more than 3"
            />
            <StatTile
              label="Outside the U.S."
              value={stats.intlShare != null ? `${Math.round(stats.intlShare * 100)}%` : '—'}
              sub={
                stats.topCountry
                  ? `${fmtCount(stats.intlCount)} firms · most from ${stats.topCountry}`
                  : `${fmtCount(stats.intlCount)} firms`
              }
            />
          </section>
        )}
        </div>

        {error && <div className="state error">{error}</div>}
        {!error && !data && <div className="state">Loading firm data…</div>}

        <DealPatternsSection patterns={dealPatterns} />

        {rankings && (
          <section className="rankings" aria-label="Rankings">
            <div className="section-head">
              <h2>Standing &amp; risk screens</h2>
              <p>
                A transparent, purely quantitative read on firm standing — modeled on how Barron’s,
                CNBC’s FA 100, and Forbes/SHOOK screen advisors, but computed only from public
                Form ADV data. Unlike those lists, every weight, screen, and peer group below is
                yours to change — and to share as a link.
              </p>
            </div>

            <MethodologyPanel config={config} onChange={setConfig} />

            <div className={`rank-grid${evenLists ? ' even' : ''}`}>
              <RankCard
                title="Top advisory firms"
                sub={[topScreenSummary(config), cohortSummary(config)].filter(Boolean).join(' · ')}
              >
                {rankings.top.length === 0 ? (
                  <div className="state">No firms pass the current eligibility screens.</div>
                ) : (
                  <ol className="rank-list">
                    {rankings.top.map(({ firm, score, cohort }, i) => (
                      <li key={firm.crd}>
                        <span className="rank-n">{i + 1}</span>
                        <span className="rank-firm">
                          <FirmLink firm={firm} siteOverrides={siteOverrides} snapshot={snapshot} />
                          <span className="firm-sub">
                            {compactUsd(firm.aum_total)} AUM · {staffOf(firm)} advisory staff
                            {cohortSummary(config) && <> · vs {cohort.label}</>}
                          </span>
                          {cohort.note && <span className="cohort-note">{cohort.note}</span>}
                        </span>
                        <span className="score-badge" title="Composite standing score (0–100)">
                          {score.toFixed(1)}
                        </span>
                      </li>
                    ))}
                  </ol>
                )}
              </RankCard>

              <RankCard
                title="Disclosure outliers"
                sub={`Firms ≥ ${compactUsd(config.risk.minAum)} AUM whose record stands out against their peers, scoring ${config.risk.threshold}+`}
              >
                {outliersLoading ? (
                  <div className="state">Loading advisor records…</div>
                ) : rankings.atRisk.length === 0 ? (
                  <div className="state">No firms currently trip the risk threshold.</div>
                ) : (
                  <ol className="rank-list">
                    {rankings.atRisk.map(({ firm, score, signals }, i) => (
                      <li key={firm.crd}>
                        <span className="rank-n">{i + 1}</span>
                        <span className="rank-firm">
                          <FirmLink firm={firm} siteOverrides={siteOverrides} snapshot={snapshot} />
                          <span className="signal-list">
                            {signals.map((s) => (
                              <span key={s}>{s}</span>
                            ))}
                          </span>
                        </span>
                        <span className="score-badge risk" title="Outlier score: how far the record stands out from peers">
                          {score}
                        </span>
                      </li>
                    ))}
                  </ol>
                )}
              </RankCard>
            </div>
            <p className="pulse-disclaimer rank-disclaimer">
              For informational purposes only. These lists are screens calculated from public
              records under the methodology described above; they are not ratings, endorsements or
              warnings. Inclusion on the outlier list indicates that a firm’s record differs from
              those of its peers and warrants review of the official record. It does not constitute
              an allegation or finding of wrongdoing, as disclosures include pending, dismissed and
              settled matters and matters concerning affiliates.{' '}
              <a href={legalPath()} onClick={(e) => navigate(e, legalPath())}>
                Full disclaimer
              </a>
              .
            </p>

            <details className="methodology">
              <summary>Methodology &amp; how it compares to third-party rankings</summary>
              <div className="method-body">
                <p>
                  <strong>Standing score (0–100).</strong> Firms must first pass the active
                  eligibility screens:{' '}
                  {config.top.maxDisclosures === 0
                    ? 'a clean Item 11 record (no Item 11 yes answers — the same hard compliance screen Forbes/SHOOK and CNBC’s FA 100 apply)'
                    : `no more than ${config.top.maxDisclosures} Item 11 yes answer${config.top.maxDisclosures === 1 ? '' : 's'}`}
                  , at least {compactUsd(config.top.minAum)} in regulatory AUM, and at least{' '}
                  {config.top.minStaff} advisory professional{config.top.minStaff === 1 ? '' : 's'}.
                  Eligible firms are then scored on the active weights:{' '}
                  <em>{weightSummary(config)}</em>.{' '}
                  {cohortSummary(config) ? (
                    <>
                      Percentile factors rank each firm within its peer cohort ({cohortSummary(config)});
                      a cohort with fewer than {MIN_COHORT_SIZE} firms falls back to the
                      next-broadest pool, and affected entries say so. Because every cohort has
                      its own leaders, scores are comparable within a cohort rather than across
                      the whole list.
                    </>
                  ) : (
                    <>Percentile factors rank each firm against all eligible firms.</>
                  )}
                </p>
                <p>
                  <strong>Disclosure outliers.</strong> Firms whose disciplinary record stands out
                  against their peers, not simply firms with a long one. The largest firms report
                  the most Item 11 yes answers because the question covers the firm <em>and every
                  advisory affiliate</em>: 63% of $100B+ firms report one, against 8% under $1B.
                  So each firm is judged against comparable firms, on a sliding scale:{' '}
                  {config.risk.points.advisorDisclosures > 0 && (
                    <>
                      the share of its own registered advisors with a disclosure on file, when that
                      share is higher than {Math.round(RISK_PARAM_DEFAULTS.advisorShareCut * 100)}% of
                      firms with {RISK_PARAM_DEFAULTS.minAdvisors}+ advisors (up to{' '}
                      {config.risk.points.advisorDisclosures} points);{' '}
                    </>
                  )}
                  {config.risk.points.recentFirmDisclosures > 0 && (
                    <>
                      dated disclosure events filed against the firm itself (not its affiliates)
                      in the last {disclosureIndex?.years ?? 5} years, when the count is in the
                      top {Math.round((1 - RISK_PARAM_DEFAULTS.sizeCut) * 100)}% for the firm’s size
                      band (up to {config.risk.points.recentFirmDisclosures} points);{' '}
                    </>
                  )}
                  {config.risk.points.disclosuresForSize > 0 && (
                    <>
                      an Item 11 count in the top{' '}
                      {Math.round((1 - RISK_PARAM_DEFAULTS.sizeCut) * 100)}% for the firm’s size band
                      (under $1B, $1–10B, $10–100B, $100B+; up to {config.risk.points.disclosuresForSize}{' '}
                      points);{' '}
                    </>
                  )}
                  {config.risk.points.commissionsPlusPerf > 0 && (
                    <>
                      commission <em>and</em> performance-fee compensation together, a stacked
                      conflict of interest ({config.risk.points.commissionsPlusPerf} points);{' '}
                    </>
                  )}
                  {config.risk.points.disclosures > 0 && (
                    <>
                      the raw Item 11 count ({config.risk.points.disclosures} points each, capped at{' '}
                      {RISK_PARAM_DEFAULTS.disclosureCap});{' '}
                    </>
                  )}
                  firms at or above {compactUsd(config.risk.minAum)} AUM scoring{' '}
                  {config.risk.threshold}+ are listed, highest first. A listing is a prompt to read
                  the filings, not a finding. Dated events come from the disclosure pages firms
                  filed or updated since{' '}
                  {disclosureIndex?.as_of ? 'January 2025' : 'the first archive we hold'}; an older
                  event a firm hasn’t touched since isn’t counted, and an advisor’s own disclosures
                  carry no dates in the SEC’s bulk data. The firm’s page lists each event; the SEC’s
                  record is complete. Affiliation counts, client load and raw Item 11 answers can be
                  switched on in the methodology panel.
                </p>
                <p>
                  <strong>Presets.</strong>{' '}
                  {PRESETS.map((p, i) => (
                    <span key={p.id}>
                      <em>{p.label}</em> — {p.description}
                      {i < PRESETS.length - 1 ? ' ' : ''}
                    </span>
                  ))}{' '}
                  Any control you change becomes a “Custom” methodology you can share with the
                  copy-link button — the URL encodes the full configuration, so the same link
                  always reproduces the same ranking.
                </p>
                <p>
                  <strong>Where it differs.</strong> Barron’s, CNBC (with AccuPoint Solutions), and
                  Forbes (with SHOOK Research) blend quantitative screens with surveys, interviews,
                  and qualitative practice reviews, and largely rank individual advisors or teams.
                  This screen is firm-level, fully reproducible, and uses only what firms report on
                  Form ADV — so treat it as a starting point for diligence, not a substitute for
                  those lists. Context on the ultra-high-net-worth segment draws on the UBS Global
                  Family Office Report and Visual Capitalist’s wealth-management research.
                </p>
                <p className="method-sources">
                  Benchmarked against:{' '}
                  {SOURCES.map((s, i) => (
                    <span key={s.url}>
                      <a href={s.url} target="_blank" rel="noreferrer">{s.name}</a>
                      {i < SOURCES.length - 1 ? ' · ' : ''}
                    </span>
                  ))}
                </p>
              </div>
            </details>
          </section>
        )}

        {data && (
          <>
            <section className="section-head">
              <h2>All firms</h2>
            </section>
            <section className="controls" aria-label="Filters">
              <span className="search">
                <span className="glyph">⌕</span>
                <input
                  placeholder="Search by firm name or CRD"
                  value={query}
                  onChange={(e) => { setQuery(e.target.value); resetPage() }}
                />
              </span>
              <button
                type="button"
                className="chip filter-toggle"
                aria-expanded={filtersOpen}
                aria-controls="filter-sheet"
                onClick={() => setFiltersOpen(true)}
              >
                Filters
                {activeFilterCount > 0 && <span className="nav-count">{activeFilterCount}</span>}
              </button>
              {filtersOpen && <div className="sheet-backdrop" onClick={() => setFiltersOpen(false)} />}
              <div
                className={`filter-body${filtersOpen ? ' open' : ''}`}
                id="filter-sheet"
                aria-label="Filters"
              >
              <div className="sheet-head">
                <strong>Filters</strong>
                <button type="button" className="sheet-clear" onClick={clearFilters} disabled={activeFilterCount === 0}>
                  Clear all
                </button>
              </div>
              <select
                value={minAum}
                onChange={(e) => { setMinAum(Number(e.target.value)); resetPage() }}
                aria-label="Minimum AUM"
              >
                {AUM_PRESETS.map((p) => (
                  <option key={p.min} value={p.min}>{p.label}</option>
                ))}
              </select>
              <select
                value={segmentFilter}
                onChange={(e) => {
                  setSegmentFilter(e.target.value)
                  setFundTypeFilter('')
                  resetPage()
                }}
                aria-label="Business model"
                title="Where the firm says most of its AUM comes from (Form ADV Item 5.D)"
              >
                <option value="">All business models</option>
                {SEGMENTS.map((seg) => (
                  <option key={seg.id} value={seg.id}>{seg.label}</option>
                ))}
              </select>
              {segmentFilter === 'private_funds' && fundTypes && (
                <select
                  value={fundTypeFilter}
                  onChange={(e) => { setFundTypeFilter(e.target.value); resetPage() }}
                  aria-label="Main fund type"
                  title="The fund type holding over half the firm’s private fund assets (Schedule D 7.B.1)"
                >
                  <option value="">All fund types</option>
                  {Object.entries(FUND_TYPE_LABELS).map(([id, label]) => (
                    <option key={id} value={id}>{label}</option>
                  ))}
                </select>
              )}
              <div className="chip-row">
              <button
                type="button"
                className="chip"
                aria-pressed={perfOnly}
                onClick={() => { setPerfOnly(!perfOnly); resetPage() }}
              >
                Performance fees
              </button>
              <button
                type="button"
                className="chip"
                aria-pressed={flaggedOnly}
                onClick={() => { setFlaggedOnly(!flaggedOnly); resetPage() }}
              >
                Has disclosures
              </button>
              {advisorBiosData !== null && (
                <button
                  type="button"
                  className="chip"
                  aria-pressed={bioOnly}
                  disabled={advisorBiosData === undefined}
                  title="Advisor bios, extracted from Form ADV Part 2B brochure supplement filings — on file for ~12% of firms"
                  onClick={() => { setBioOnly(!bioOnly); resetPage() }}
                >
                  Has advisor bios
                </button>
              )}
              <button
                type="button"
                className="chip"
                aria-pressed={familyOfficeOnly}
                title="Firms that call themselves a family office, plus wealth managers averaging $25M+ per high-net-worth client. Not a legal classification: single-family offices are exempt from registering and never appear here."
                onClick={() => { setFamilyOfficeOnly(!familyOfficeOnly); resetPage() }}
              >
                Family-office style
              </button>
              <button
                type="button"
                className="chip"
                aria-pressed={brokerDealerOnly}
                title="Also registered as a broker-dealer (Item 6.A) or affiliated with one (Item 7.A)"
                onClick={() => { setBrokerDealerOnly(!brokerDealerOnly); resetPage() }}
              >
                Broker-dealer ties
              </button>
              {dealFlagsData !== null &&
                DEAL_FLAG_DEFS.map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    className="chip"
                    aria-pressed={!!dealFilters[d.id]}
                    disabled={dealFlagsData === undefined}
                    title={d.description}
                    onClick={() => {
                      setDealFilters((prev) => ({ ...prev, [d.id]: !prev[d.id] }))
                      resetPage()
                    }}
                  >
                    {d.label}
                  </button>
                ))}
              </div>
              <button type="button" className="sheet-done" onClick={() => setFiltersOpen(false)}>
                Show {firms.length.toLocaleString()} firms
              </button>
              </div>
              <span className="result-count">
                {firms.length.toLocaleString()} of {data.count.toLocaleString()} firms
              </span>
            </section>

            <section className="table-card">
              <table className="firms-table">
                <thead>
                  <tr>
                    <SortHeader id="firm" sortField={sortField} sortDir={sortDir} onSort={handleSort}>
                      Firm
                    </SortHeader>
                    <SortHeader id="aum" sortField={sortField} sortDir={sortDir} onSort={handleSort} className="num">
                      Total AUM
                    </SortHeader>
                    <SortHeader id="discretionary" sortField={sortField} sortDir={sortDir} onSort={handleSort}>
                      Discretionary
                    </SortHeader>
                    <SortHeader id="staff" sortField={sortField} sortDir={sortDir} onSort={handleSort} className="num">
                      Advisory staff
                    </SortHeader>
                    <SortHeader id="fee" sortField={sortField} sortDir={sortDir} onSort={handleSort}>
                      Fee structure
                    </SortHeader>
                    <SortHeader
                      id="affiliations"
                      sortField={sortField}
                      sortDir={sortDir}
                      onSort={handleSort}
                      className="num"
                    >
                      Affiliations
                    </SortHeader>
                    <SortHeader id="flags" sortField={sortField} sortDir={sortDir} onSort={handleSort} className="num">
                      <span title="Item 11 yes answers — affirmative answers on Form ADV, not a count of events">
                        Item 11
                      </span>
                    </SortHeader>
                    {dealFlagsData !== null && (
                      <SortHeader id="deal" sortField={sortField} sortDir={sortDir} onSort={handleSort}>
                        Deal structuring
                      </SortHeader>
                    )}
                    {advisorBiosData !== null && (
                      <SortHeader
                        id="bios"
                        sortField={sortField}
                        sortDir={sortDir}
                        onSort={handleSort}
                        className="num"
                      >
                        Advisor bios
                      </SortHeader>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {visible.map((f) => (
                    <tr key={f.crd}>
                      <td>
                        <FirmNameCell firm={f} siteOverrides={siteOverrides} snapshot={snapshot} />
                      </td>
                      <td className="num">{compactUsd(f.aum_total)}</td>
                      <td><DiscretionaryMeter firm={f} /></td>
                      <td className="num">
                        {(f.employees_advisory ?? f.employees_total)?.toLocaleString() ?? '—'}
                      </td>
                      <td>
                        <span className="fee-chips">
                          {f.fee_pct_of_aum && <span className="fee-chip">% of AUM</span>}
                          {f.fee_performance_based && <span className="fee-chip">Performance</span>}
                          {f.fee_commissions && <span className="fee-chip">Commissions</span>}
                          {!f.fee_pct_of_aum && !f.fee_performance_based && !f.fee_commissions && (
                            <span className="flag-none">—</span>
                          )}
                        </span>
                      </td>
                      <td className="num">{f.affil_count || <span className="flag-none">0</span>}</td>
                      <td className="num">
                        {f.disciplinary_flag_count > 0 ? (
                          <span className="flag-badge" title="Item 11 yes answers — not a count of events">
                            ⚑ {f.disciplinary_flag_count}
                          </span>
                        ) : (
                          <span className="flag-none">0</span>
                        )}
                      </td>
                      {dealFlagsData !== null && (
                        <td>
                          <DealFlagsCell crd={f.crd} data={dealFlagsData} />
                        </td>
                      )}
                      {advisorBiosData !== null && (
                        <td className="num">
                          <AdvisorBiosCell crd={f.crd} data={advisorBiosData} />
                        </td>
                      )}
                    </tr>
                  ))}
                  {visible.length === 0 && (
                    <tr>
                      <td
                        colSpan={7 + (dealFlagsData !== null ? 1 : 0) + (advisorBiosData !== null ? 1 : 0)}
                        className="state"
                      >
                        No firms match the current filters.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
              {firms.length > limit && (
                <div className="table-foot">
                  <button type="button" className="show-more" onClick={() => setLimit(limit + PAGE * 4)}>
                    Show more ({(firms.length - limit).toLocaleString()} remaining)
                  </button>
                </div>
              )}
            </section>
          </>
        )}
      </main>

      {data && (
        <footer className="about">
              <h2>About this data</h2>
              <dl className="about-grid">
                <div>
                  <dt>Source &amp; freshness</dt>
                  <dd>
                    Built from the SEC’s{' '}
                    <a href="https://adviserinfo.sec.gov/" target="_blank" rel="noreferrer">
                      Investment Adviser Public Disclosure (IAPD)
                    </a>{' '}
                    Form ADV bulk feed, snapshot dated {data.generated_at.slice(0, 10)}. The firm
                    list is refreshed automatically. Brochure language, ownership, private funds, and
                    the industry series come from separate public filings and are updated on their own
                    schedule. Regulatory AUM, headcount, fee structure, and client figures are as
                    reported by each firm in Form ADV Part 1A (Items 5 and 7).
                  </dd>
                </div>
                <div>
                  <dt>Self-reported figures</dt>
                  <dd>
                    Form ADV is a regulatory filing completed by the firms themselves. Figures may
                    be stale between amendments, and regulatory AUM is defined by SEC rules — it is
                    not the same as advisory assets marketed elsewhere. Always verify a firm
                    directly on its IAPD page (linked from every CRD number here).
                  </dd>
                </div>
                <div>
                  <dt>Regulatory AUM is not client wealth</dt>
                  <dd>
                    Regulatory AUM includes institutional and fund assets, such as mutual funds,
                    ETFs and pension plans, and is reported gross of leverage. The same assets may
                    be counted more than once: affiliated advisers within one group each file
                    separately, and sub-advised assets may be reported by both the adviser and the
                    sub-adviser. The figures should therefore not be added together across firms,
                    and no total is shown. Exempt reporting advisers, which do not report
                    regulatory AUM, are not included.
                  </dd>
                </div>
                <div>
                  <dt>Disclosures ≠ misconduct</dt>
                  <dd>
                    “Item 11 yes answers” counts affirmative answers to Form ADV Item 11, which covers
                    criminal, regulatory, and civil-judicial events — including matters that were
                    settled, dismissed, or involve affiliates rather than the firm itself. It is not
                    a count of dated events. Dated events on firm pages come from the disclosure
                    pages firms filed or updated in the period stated there, and an individual’s
                    disclosure badge shows only that a category is on file. A yes answer is a reason
                    to read the underlying record, not a finding of wrongdoing.
                  </dd>
                </div>
                <div>
                  <dt>Rankings &amp; risk screens</dt>
                  <dd>
                    The standing and risk lists are computed from the published methodology above —
                    they are informational screens, not endorsements, ratings, or recommendations
                    of any firm. This site is independent and is not affiliated with, sponsored by,
                    or endorsed by the SEC, FINRA, Barron’s, CNBC, Forbes, SHOOK Research, UBS, or
                    Visual Capitalist; third-party names are referenced only to describe comparable
                    methodologies.
                  </dd>
                </div>
                <div>
                  <dt>No investment advice</dt>
                  <dd>
                    Nothing on this site is investment, legal, or tax advice, or a solicitation to
                    engage any adviser. Selecting an adviser involves factors this data cannot
                    capture. Consult a qualified professional before making financial decisions.
                    This site is not a consumer reporting agency and must not be used for
                    employment, credit, insurance or other FCRA decisions.{' '}
                    <a href={legalPath()} onClick={(e) => navigate(e, legalPath())}>
                      Full disclaimer and terms of use
                    </a>
                    .
                  </dd>
                </div>
                <div>
                  <dt>Abbreviations used on this site</dt>
                  <dd>
                    <strong>AUM</strong> = assets under management. <strong>CRD</strong> = Central
                    Registration Depository number, the SEC/FINRA identifier for a firm or
                    individual (links to the IAPD page above use it). <strong>GP / LP</strong> =
                    general partner / limited partner — in the “Affiliated GP / LP”
                    deal-structuring flag, the general partner is the entity that manages a fund
                    and the limited partners are the passive investors in it.
                  </dd>
                </div>
          </dl>
        </footer>
      )}
      </>
      )}
      </Suspense>
      {/* While a firm page's data loads, the pre-rendered summary (a sibling
          of the React root) stands in below this tree; a full footer here
          would sit above it and fill a phone's first screen. The firm profile
          carries the full notice itself, so its footer is the link alone. */}
      {!(firmCrd != null && prerendered && !data && !error) && (
        <SiteFooter
          snapshot={data?.generated_at?.slice(0, 10)}
          compact={firmCrd != null && !firmView && data?.firms?.some((f) => f.crd === firmCrd)}
        />
      )}
      {/* Phones: the same destinations as a bar under the thumb. It sits
          outside the header because the header's backdrop-filter would
          otherwise pin a fixed child to the header instead of the screen. */}
      <nav className="tabbar" aria-label="Main">
        {navItems.map((item) => (
          <a
            key={item.id}
            className={`tab${item.active ? ' active' : ''}`}
            href={item.href}
            aria-current={item.active ? 'page' : undefined}
            onClick={(e) => navigate(e, item.href)}
          >
            <span className="tab-icon" aria-hidden="true">
              {TAB_ICONS[item.id]}
              {item.count > 0 && <span className="tab-count">{item.count}</span>}
            </span>
            <span className="tab-label">{item.label}</span>
          </a>
        ))}
      </nav>
    </>
  )
}

const iconProps = {
  width: 22,
  height: 22,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.8,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
}

const TAB_ICONS = {
  pulse: (
    <svg {...iconProps}><path d="M3 12h4l2.5-6 5 12 2.5-6H21" /></svg>
  ),
  compare: (
    <svg {...iconProps}><rect x="3.5" y="4" width="7" height="16" rx="1.5" /><rect x="13.5" y="4" width="7" height="16" rx="1.5" /></svg>
  ),
  fees: (
    <svg {...iconProps}><circle cx="12" cy="12" r="8.5" /><path d="M14.8 9.2c-.5-.8-1.5-1.3-2.8-1.3-1.6 0-2.7.8-2.7 2 0 2.9 5.6 1.4 5.6 4.3 0 1.2-1.2 2-2.9 2-1.3 0-2.4-.5-2.9-1.4M12 6.5v11" /></svg>
  ),
  benchmark: (
    <svg {...iconProps}><path d="M4 20V11M10 20V5M16 20v-7M21 20H3" /></svg>
  ),
  watchlist: (
    <svg {...iconProps}><path d="m12 3.8 2.5 5.1 5.6.8-4 4 .9 5.6-5-2.6-5 2.6.9-5.6-4-4 5.6-.8z" /></svg>
  ),
}
