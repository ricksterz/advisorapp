import { staffOf } from '../benchmarking/factors.js'
import { percentiler } from '../benchmarking/engine.js'
import { FIRM_NOT_FOUND_TITLE, NOT_FOUND_DESCRIPTION, usePageMeta } from '../pageMeta.js'
import { firmDescription, firmSummary, firmTitle, relatedFirms } from '../firmSeo.js'
import { useFirmGrowth } from '../growth.js'
import { BASE, advisersPath, benchmarkPath, comparePath, diligencePath, firmPath, legalPath, navigate, reportPath } from '../router.js'
import WatchButton from './WatchButton.jsx'
import { DEAL_FLAG_DEFS, useDealFlags } from '../dealFlags.js'
import { DISCLOSURE_FLAG_DEFS, useAdvisorBios } from '../advisorBios.js'
import { PROVIDER_ROLE_LABELS, useFirmPrivateFunds } from '../privateFunds.js'
import { fmtCompactUsd, fmtCount, fmtQuarter, ordinal } from '../pulse.js'
import { useFirmHistory } from '../firmHistory.js'
import { useFirmOwners, useOwnershipChanges } from '../firmOwners.js'
import { resolveWebsite, useWebsiteOverrides, websiteNote } from '../websiteOverrides.js'
import { TrendLine } from './PulsePage.jsx'
import CopyLinkButton from './CopyLinkButton.jsx'
import FirmFavicon from './FirmFavicon.jsx'
import { useForm13f } from '../form13f.js'
import { leverageHeadline, leverageProfile } from '../leverage.js'
import { peerCohort } from '../peers.js'
import { aumShare, firmSegment, firmTags, SEGMENT_BY_ID, useFundTypes } from '../segments.js'
import { contactHref } from '../contact.js'
import AdvisorsCard from './AdvisorsCard.jsx'
import { usePhone } from './usePhone.js'
import DisclosuresCard from './DisclosuresCard.jsx'
import GrowthCard from './GrowthCard.jsx'
import LeverageCard from './LeverageCard.jsx'
import DataNote from './DataNote.jsx'
import ArchiveBanner from './ArchiveBanner.jsx'

import { brochureUrl, iapdUrl } from '../sources.js'
import { useFirmDocs } from '../firmDocs.js'

// Item 5.D column (3), grouped the way segments are.
const AUM_MIX_GROUPS = [
  ['wealth', 'Individuals & high-net-worth'],
  ['private_funds', 'Private funds'],
  ['registered_funds', 'Mutual funds, ETFs & BDCs'],
  ['institutional', 'Institutions'],
]

const CLIENT_MIX_FIELDS = [
  ['pct_clients_individuals', 'Individuals'],
  ['pct_clients_hnw_individuals', 'High-net-worth individuals'],
  ['pct_clients_pooled_vehicles', 'Pooled investment vehicles'],
  ['pct_clients_pension_plans', 'Pension & profit-sharing plans'],
  ['pct_clients_corporations', 'Corporations'],
  ['pct_clients_other', 'Other'],
]

export const websiteHost = (url) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return null
  }
}

const fmtUsd = (v) =>
  v == null ? '—' : `$${Math.round(v).toLocaleString()}`

function DealStructuringCard({ crd }) {
  const flags = useDealFlags(crd)
  if (!flags) return null // still loading, file unavailable, or firm not scanned
  return (
    <div className="detail-card">
      <h2>Deal-structuring signals</h2>
      <div className="deal-flags">
        {DEAL_FLAG_DEFS.map(({ id, label, description, evidenceKey }) => (
          <div key={id} className="deal-flag" title={description}>
            <span
              className={flags[id] ? 'deal-flag-chip on' : 'deal-flag-chip'}
              role="img"
              aria-label={flags[id] ? 'Flagged' : 'Not flagged'}
            >
              {flags[id] ? '⚑' : '—'}
            </span>
            <span className="deal-flag-body">
              <span className="deal-flag-label">{label}</span>
              {flags[id] && flags.evidence?.[evidenceKey] && (
                <span className="deal-flag-quote">“…{flags.evidence[evidenceKey]}…”</span>
              )}
            </span>
          </div>
        ))}
      </div>
      <p className="detail-note">
        Keyword scan of the firm’s Form ADV Part 2A brochure(s) — a flag means the language
        appears affirmatively; it is context, not a finding. Read the brochure itself (linked
        above) before drawing conclusions.
      </p>
    </div>
  )
}

function Form13fCard({ crd, firmName }) {
  const view = useForm13f(crd)
  if (!view) return null // loading, unavailable, or no 13F coverage for this firm
  const { filer, own, period, filingUrl } = view
  const reliable = filer.values_reliable
  return (
    <div className="detail-card holdings-card">
      <h2>13F equity holdings</h2>
      <p className="detail-note holdings-intro">
        {own ? (
          <>
            {fmtQuarter(period)} filing by {filer.name}
            {/\.$/.test(filer.name) ? '' : '.'}
          </>
        ) : (
          <>
            {firmName} doesn’t file its own 13F. Its holdings are reported in{' '}
            <strong>{filer.name}</strong>’s combined {fmtQuarter(period)} filing, and the figures
            below are that whole combined report, not this firm’s share of it.
          </>
        )}
      </p>
      <div className="holdings-stats">
        <div>
          <div className="holdings-stat-value">{reliable ? fmtCompactUsd(filer.value) : '—'}</div>
          <div className="holdings-stat-label">reported value</div>
        </div>
        <div>
          <div className="holdings-stat-value">{filer.positions.toLocaleString()}</div>
          <div className="holdings-stat-label">positions</div>
        </div>
        {reliable && filer.options_value ? (
          <div>
            <div className="holdings-stat-value">{fmtCompactUsd(filer.options_value)}</div>
            <div className="holdings-stat-label">options, notional</div>
          </div>
        ) : null}
      </div>
      {filer.top.length > 0 && (
        <table className="pulse-table">
          <thead>
            <tr>
              <th>Largest positions</th>
              {reliable && <th className="num">Share</th>}
              {reliable && <th className="num">Value</th>}
            </tr>
          </thead>
          <tbody>
            {filer.top.map((h) => (
              <tr key={h.cusip}>
                <td>{h.issuer}</td>
                {reliable && <td className="num">{(h.pct * 100).toFixed(1)}%</td>}
                {reliable && <td className="num">{fmtCompactUsd(h.value)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="detail-note">
        A 13F lists US-listed stocks, ETFs, options and convertibles held at quarter end. It
        isn’t assets under management: bonds, private funds and cash never appear on it. Options
        are shown as notional value and kept out of the total. Holdings are as of quarter end and
        may have changed since; they are reported, not recommended.
        {!reliable && ' This filing’s dollar amounts don’t reconcile with market prices, so its largest positions are listed without dollar figures.'}
        {filingUrl && (
          <>
            {' '}
            <a href={filingUrl} target="_blank" rel="noreferrer">
              View the filing on SEC.gov ↗
            </a>
          </>
        )}
      </p>
    </div>
  )
}

const PRIVATE_FUNDS_SHOWN = 20

function PrivateFundsCard({ crd }) {
  const funds = useFirmPrivateFunds(crd)
  if (!funds || funds.length === 0) return null // loading, unavailable, or no funds for this firm
  const shown = funds.slice(0, PRIVATE_FUNDS_SHOWN)
  const hiddenCount = funds.length - shown.length
  return (
    <div className="detail-card private-funds-card">
      <h2>Private funds</h2>
      <table className="pulse-table">
        <thead>
          <tr>
            <th>Fund</th>
            <th>Type</th>
            <th>Domicile</th>
            <th className="num">GAV</th>
            <th>Providers</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((f) => (
            <tr key={f.fund_id}>
              <td className="fund-name">
                {f.name}
                {f.is_master_fund && <span className="fund-tag">master</span>}
                {f.is_feeder_fund && <span className="fund-tag">feeder</span>}
              </td>
              <td className="fund-type">{f.type}</td>
              <td className="fund-domicile">{f.domicile}</td>
              <td className="num fund-gav">{fmtCompactUsd(f.gav)}</td>
              <td className="fund-providers">
                {f.providers.map((p, i) => (
                  <span key={`${p.role}-${p.name}-${i}`} className="fund-provider" title={PROVIDER_ROLE_LABELS[p.role] ?? p.role}>
                    {p.name}
                  </span>
                ))}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {hiddenCount > 0 && (
        <p className="detail-note">
          {hiddenCount} more fund{hiddenCount === 1 ? '' : 's'} not shown, sorted by gross asset value.
        </p>
      )}
      <p className="detail-note">
        From Form ADV Schedule D 7.B.1, the firm’s own current filing — not a live feed. Feeder-fund
        GAV overlaps with its master fund’s, so treat each fund’s figure as reported, not additive
        across the table.
      </p>
    </div>
  )
}

function DisclosureBadge({ disclosures }) {
  const active = DISCLOSURE_FLAG_DEFS.filter((d) => disclosures.flags[d.key])
  if (!active.length) return null
  const title = `${active.map((d) => d.label).join(', ')} — see IAPD for detail`
  return (
    <a
      className="advisor-disclosure-chip"
      href={disclosures.iapd_link}
      target="_blank"
      rel="noreferrer"
      title={title}
    >
      ⚑ {disclosures.flag_count} disclosure{disclosures.flag_count === 1 ? '' : 's'}
    </a>
  )
}

function AdvisorBiosCard({ crd }) {
  const bios = useAdvisorBios(crd)
  if (!bios || bios.length === 0) return null // loading, unavailable, or no advisors extracted for this firm
  const anyDisclosures = bios.some((b) => b.disclosures)
  return (
    <div className="detail-card advisor-bios-card">
      <h2>Advisor bios</h2>
      <div className="advisor-bios">
        {bios.map((b, i) => (
          <div key={`${b.source_version_id}-${i}`} className="advisor-bio">
            <div className="advisor-bio-name">
              {b.name}
              {b.crd && <span className="advisor-bio-crd">CRD {b.crd}</span>}
              {b.disclosures && <DisclosureBadge disclosures={b.disclosures} />}
            </div>
            <p className="advisor-bio-text">{b.bio}</p>
          </div>
        ))}
      </div>
      <DataNote>
        Text extracted from Form ADV Part 2B brochure supplement filings — each advisor’s own
        regulatory disclosure of their education and business background. Not verified or
        curated; it is context, not a finding. Read the source brochure (linked above) before
        drawing conclusions.
        {anyDisclosures && (
          <>
            {' '}
            Disclosure flags (⚑), where shown, come from the SEC’s public individual-adviser feed
            and mark categories with at least one reported event — not a count of events, and not
            a finding of wrongdoing. Follow the flag to the individual’s IAPD summary for the
            actual record.
          </>
        )}
      </DataNote>
    </div>
  )
}

// Ownership & control (etl/ownership.py) — Schedule A direct owners and
// officers, then Schedule B's indirect chain above them. Split by schedule
// because they answer different questions and their ownership-code sets are
// not the same; the ETL resolves each stake label from the (schedule, code)
// pair so this only renders what it is given.
function OwnersCard({ crd }) {
  const entry = useFirmOwners(crd)
  if (!entry?.owners?.length) return null
  const direct = entry.owners.filter((o) => o.schedule === 'A')
  const indirect = entry.owners.filter((o) => o.schedule === 'B')

  const row = (o, i) => (
    <tr key={`${o.name}-${o.owns ?? ''}-${i}`}>
      <td>
        {o.name}
        {o.is_individual ? null : <span className="fund-tag">entity</span>}
        {o.foreign && <span className="fund-tag">foreign</span>}
        {o.public_reporting && <span className="fund-tag">public co.</span>}
        {o.owns && <span className="owner-owns">holds its stake through {o.owns}</span>}
      </td>
      <td data-label="Role">{o.title ?? '—'}</td>
      <td className="num" data-label="Stake">{o.stake ?? '—'}</td>
      <td className="num" data-label="Since">{o.since ?? '—'}</td>
    </tr>
  )

  const table = (title, rows) =>
    rows.length ? (
      <>
        <h3 className="owner-group">{title}</h3>
        <table className="pulse-table stack-mobile">
          <thead>
            <tr>
              <th>Name</th>
              <th>Title or status</th>
              <th className="num">Stake</th>
              <th className="num">Since</th>
            </tr>
          </thead>
          <tbody>{rows.map(row)}</tbody>
        </table>
      </>
    ) : null

  return (
    <div className="detail-card owners-card">
      <h2>Ownership & control</h2>
      {table('Direct owners & executive officers', direct)}
      {table('Indirect owners', indirect)}
      {entry.omitted > 0 && (
        <p className="detail-note">
          {entry.omitted} further {entry.omitted === 1 ? 'party' : 'parties'} on this filing are not
          shown.
        </p>
      )}
      <DataNote>
        Form ADV Schedule A (direct owners and executive officers) and Schedule B (the indirect
        owners above them), from this firm’s most recent filing to report them. Stake is the
        ownership band as filed, not an exact percentage — the SEC collects ranges. On Schedule B,
        “Other” covers general partners, trustees and elected managers, who hold control without a
        percentage stake. “Since” is when the person or entity acquired that status, as filed.
      </DataNote>
    </div>
  )
}

const CHANGE_KINDS = {
  added: { mark: '+', label: 'joined', className: 'change-added' },
  removed: { mark: '−', label: 'left', className: 'change-removed' },
  stake_changed: { mark: '±', label: 'stake changed', className: 'change-stake' },
}

// Ownership changes over time (etl/ownership_changes.py), diffed between
// consecutive filings. Grouped by filing date because that is the unit the
// data actually has — the SEC records what a filing said, not the day a
// person started, so a date here means "first filing that reported this".
function OwnershipChangesCard({ crd }) {
  const timeline = useOwnershipChanges(crd)
  if (!timeline?.length) return null

  return (
    <div className="detail-card ownership-changes-card">
      <h2>Ownership changes</h2>
      <ol className="change-timeline">
        {timeline.map((entry) => (
          <li key={entry.filing_id}>
            <div className="change-date">{entry.date}</div>
            <ul className="change-events">
              {entry.events.map((e, i) => {
                const kind = CHANGE_KINDS[e.type] ?? CHANGE_KINDS.stake_changed
                return (
                  <li key={`${e.name}-${e.type}-${i}`}>
                    <span className={`change-mark ${kind.className}`} title={kind.label} aria-hidden="true">
                      {kind.mark}
                    </span>
                    <span className="change-body">
                      <span className="change-name">
                        {e.name}
                        {!e.is_individual && <span className="fund-tag">entity</span>}
                      </span>
                      {/* long role lists (up to ~600 chars) are clamped by CSS;
                          the full text stays available on hover */}
                      {e.title && (
                        <span className="change-title" title={e.title}>
                          {e.title}
                        </span>
                      )}
                      <span className="change-meta">
                        <span className="sr-label">{kind.label}</span>
                        {e.type === 'stake_changed' && e.from_stake
                          ? ` · ${e.from_stake} → ${e.stake}`
                          : e.stake
                            ? ` · ${e.stake}`
                            : ''}
                        {e.owns && ` · via ${e.owns}`}
                      </span>
                    </span>
                  </li>
                )
              })}
            </ul>
          </li>
        ))}
      </ol>
      <DataNote>
        Differences between this firm’s consecutive Form ADV filings, so each date is the first
        filing to report the change, not necessarily the day it happened — a firm that amends
        annually can report a departure months after the fact. Stakes are the filed bands, and a
        party is matched across filings by its SEC OwnerID where one exists, otherwise by name,
        always within the same schedule and parent entity.
      </DataNote>
    </div>
  )
}

// Trend across published Pulse quarters (etl/firm_history.py) — the same
// firm_snapshots rows pulse_stats.py aggregates into industry medians,
// unaggregated and looked up by CRD. A single-quarter firm has nothing to
// trend, so it renders nothing rather than a one-row table.
function FirmHistoryCard({ crd }) {
  const history = useFirmHistory(crd)
  if (!history) return null
  const { quarters, aum_total: aum, employees_advisory: staff, disciplinary_flag_count: disc } = history
  if (quarters.filter((_, i) => aum[i] != null).length < 2) return null

  return (
    <div className="detail-card firm-history-card">
      {/* The sparkline is captioned and sits on the heading row: floated
          unlabelled at the card's top-right it read as a stray blue line and
          collided with the table header beneath it. */}
      <div className="firm-history-head">
        <h2>History</h2>
        <span className="firm-history-spark">
          <span className="firm-history-spark-label">Regulatory AUM trend</span>
          <TrendLine values={aum} width={110} height={22} />
        </span>
      </div>
      <table className="pulse-table">
        <thead>
          <tr>
            <th>Quarter</th>
            <th className="num">AUM</th>
            <th className="num">Advisory staff</th>
            <th className="num" title="Item 11 yes answers, not a count of events">Item 11</th>
          </tr>
        </thead>
        <tbody>
          {quarters.map((q, i) => (
            <tr key={q}>
              <td className="nowrap">{fmtQuarter(q)}</td>
              <td className="num">{aum[i] != null ? fmtCompactUsd(aum[i]) : '—'}</td>
              <td className="num">{fmtCount(staff[i])}</td>
              <td className="num">{fmtCount(disc[i])}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <DataNote>
        From the same quarterly snapshots Industry Pulse aggregates — published only for quarters
        meeting Pulse’s completeness threshold, so a gap means the firm fell below it that quarter,
        not that nothing changed. Advisory-staff counts can swing sharply between quarters for
        reasons unrelated to hiring or layoffs: Form ADV Item 5.B’s basis for the count is not
        always applied consistently filing to filing, so a jump is a prompt to check the underlying
        filing, not evidence of a real event on its own. The Item 11 column counts yes answers on
        Form ADV, not dated events.
      </DataNote>
    </div>
  )
}

const SITE_URL = 'https://open-disclosure.com'

// Per-firm title + meta description, applied on client-side navigation.
//
// This is NOT what crawlers use. Google rendered the page but judged the
// canonical it was *served* — the homepage's — and reported every firm URL as
// "Alternate page with proper canonical tag", consolidating ~17K pages into
// the homepage. etl/gen_static_pages.py now bakes the correct canonical and
// title into a real HTML file per route at build time, which is what search
// engines actually read. These runtime updates still matter for in-app
// navigation (where no document load happens) and for link-preview scrapers
// that run JS, so both layers are kept deliberately in sync — change the
// strings here and in gen_static_pages.py together.
// Re-export so existing tests keep importing the hydrated description from here.
export { firmDescription }

function useFirmPageMeta(firm, archived = false) {
  usePageMeta({
    title: firm ? firmTitle(firm, archived) : FIRM_NOT_FOUND_TITLE,
    description: firm ? firmDescription(firm, archived) : NOT_FOUND_DESCRIPTION,
    path: firm ? `firm/${firm.crd}` : null,
    notFound: !firm,
  })
}

function RelatedList({ heading, firms, moreHref, moreLabel }) {
  if (!firms.length && !moreHref) return null
  return (
    <nav className="detail-card" aria-label={heading}>
      <h2>{heading}</h2>
      <ul className="prerender-facts">
        {firms.map((item) => (
          <li key={item.crd}>
            <a href={firmPath(item.crd)} onClick={(e) => navigate(e, firmPath(item.crd))}>
              {item.business_name || item.legal_name}
            </a>
            <span className="detail-note">
              {' '}
              CRD {item.crd}
              {item.aum_total != null ? ` · ${fmtCompactUsd(item.aum_total)}` : ''}
            </span>
          </li>
        ))}
      </ul>
      {moreHref && (
        <p className="detail-note">
          <a href={moreHref} onClick={(e) => navigate(e, moreHref)}>
            {moreLabel}
          </a>
        </p>
      )}
    </nav>
  )
}

// "How does this compare?" — live percentile ranks vs same-segment,
// same-AUM-band peers (peers.js, shared with the report, Compare and Benchmark
// My Firm), computed with the ranking engine's own percentiler. Bands are the
// operational leverage card's, so the header never names two different bands.
function CompareStrip({ firm, allFirms }) {
  const cohort = peerCohort(firm, allFirms)
  if (!cohort) return null // a percentile over a handful of peers is noise
  const { peers, band } = cohort
  const peerLabel = cohort.bySegment ? SEGMENT_BY_ID[cohort.segment].plural : 'firms'

  const staff = staffOf(firm)
  const metrics = [
    {
      label: 'AUM',
      pct: percentiler(peers.map((f) => f.aum_total))(firm.aum_total),
      have: firm.aum_total != null,
    },
    {
      label: 'AUM per professional',
      pct: percentiler(peers.map((f) => (staffOf(f) > 0 ? f.aum_total / staffOf(f) : NaN)))(
        staff > 0 ? firm.aum_total / staff : NaN,
      ),
      have: staff > 0 && firm.aum_total != null,
    },
  ]
  const peerDisclosures = peers.map((f) => f.disciplinary_flag_count ?? 0).sort((a, b) => a - b)
  const medianDisclosures = peerDisclosures[Math.floor(peerDisclosures.length / 2)]

  return (
    <div className="compare-strip">
      <span className="compare-title">
        vs {peers.length.toLocaleString()} {peerLabel} ({band}):
      </span>
      {metrics.filter((m) => m.have).map((m) => (
        <span key={m.label} className="compare-item">
          {m.label} <strong>{ordinal(Math.round(m.pct * 100))}</strong> pctile
        </span>
      ))}
      <span
        className={`compare-item ${
          (firm.disciplinary_flag_count ?? 0) > medianDisclosures ? 'compare-worse' : ''
        }`}
      >
        Item 11 yes answers <strong>{fmtCount(firm.disciplinary_flag_count ?? 0)}</strong> vs median{' '}
        {medianDisclosures}
      </span>
    </div>
  )
}

function BackLink() {
  return (
    <a className="back-link" href={BASE} onClick={(e) => navigate(e, BASE)}>
      ← All firms
    </a>
  )
}

function OutboundLink({ href, children, sub }) {
  return (
    <a className="doc-link" href={href} target="_blank" rel="noreferrer">
      <span className="doc-link-name">{children} ↗</span>
      {sub && <span className="doc-link-sub">{sub}</span>}
    </a>
  )
}

export default function FirmDetail({ firm, crd, allFirms, snapshot, archived = false }) {
  const docs = useFirmDocs(crd)
  const overrides = useWebsiteOverrides()
  const fundTypes = useFundTypes()
  const growth = useFirmGrowth(crd)
  const funds = useFirmPrivateFunds(crd)
  useFirmPageMeta(firm, archived)
  const phone = usePhone()

  if (!firm) {
    return (
      <section className="firm-detail">
        <BackLink />
        <h1>Firm not found</h1>
        <div className="state">No firm with CRD {crd} in this snapshot. It may have withdrawn its registration.</div>
      </section>
    )
  }

  // Link where the filed URL actually resolves today. A firm that rebranded
  // or was acquired still files its old domain, so linking the filed value
  // verbatim sends people to the wrong company — or nowhere.
  const site = resolveWebsite(overrides, firm.crd, firm.website_url)
  const host = site.url ? websiteHost(site.url) : null
  const mixReported = CLIENT_MIX_FIELDS.some(([f]) => firm[f] != null)
  const segment = firmSegment(firm)
  const tags = firmTags(firm, fundTypes)
  const leverage = leverageProfile(firm, allFirms)
  const aumMixReported = firm.aum_mix != null
  const discShare = firm.aum_total
    ? Math.max(0, Math.min(1, (firm.aum_discretionary ?? 0) / firm.aum_total))
    : null

  // The headline figures. Phones show them straight after the summary, ahead of
  // the tools and document links, so they aren't a screen and a half down.
  const tiles = (
    <div className="tiles">
      <div className="tile">
        <div className="label">Regulatory AUM</div>
        {/* Compact headline, exact figure below: the largest advisers report
            13-digit AUM ("$2,196,452,587,467"), which overflowed the tile
            and clipped mid-number. This also matches how AUM reads in the
            History table directly beneath it. */}
        <div className="value">{fmtCompactUsd(firm.aum_total)}</div>
        <div className="sub">
          {fmtUsd(firm.aum_total)}
          {discShare != null && <> · {Math.round(discShare * 100)}% discretionary</>}
        </div>
      </div>
      <div className="tile">
        <div className="label">Advisory professionals</div>
        <div className="value">{fmtCount(staffOf(firm))}</div>
        {firm.employees_total != null && (
          <div className="sub">{fmtCount(firm.employees_total)} employees total</div>
        )}
      </div>
      <div className="tile">
        <div className="label">Accounts</div>
        <div className="value">{firm.accounts_total?.toLocaleString() ?? 'Not reported'}</div>
      </div>
      <div className="tile">
        <div className="label">Item 11 yes answers</div>
        <div className="value">{fmtCount(firm.disciplinary_flag_count ?? 0)}</div>
        <div className="sub">Affirmative answers on Form ADV — not a count of events</div>
      </div>
    </div>
  )

  const asOf = archived ? firm.last_seen || snapshot : snapshot

  const related = relatedFirms(firm, allFirms)
  const summary = firmSummary(firm, {
    archived,
    growth: growth ?? null,
    funds: funds ?? null,
    fundType: fundTypes?.firms?.[String(firm.crd)] ?? null,
  })
  const locationLabel = firm.state || firm.country

  return (
    <section className="firm-detail">
      <nav className="prerender-crumbs" aria-label="Breadcrumb">
        <a href={BASE} onClick={(e) => navigate(e, BASE)}>
          Open Disclosure
        </a>
        {related.hub && (
          <>
            {' · '}
            <a href={advisersPath(related.hub.slug)} onClick={(e) => navigate(e, advisersPath(related.hub.slug))}>
              {related.hub.label}
            </a>
          </>
        )}
        {' · '}
        <span>{firm.business_name || firm.legal_name}</span>
      </nav>
      <BackLink />
      {archived && <ArchiveBanner crd={firm.crd} />}

      <div className="detail-head">
        <div className="detail-title-row">
          <div className="detail-title-name">
            <FirmFavicon host={host} size={28} className="detail-favicon" />
            <h1>{firm.business_name || firm.legal_name}</h1>
          </div>
          <div className="detail-actions">
          {/* Share the canonical absolute URL, not window.location: the page
              is reachable on the Pages mirror and on localhost, and a link
              pasted into an email should point at the indexed page. */}
          <CopyLinkButton
            url={`${SITE_URL}/firm/${firm.crd}`}
            label="Copy link"
            className="chip share-link"
            trackAs="firm"
            title={`Copy a shareable link to ${firm.business_name || firm.legal_name}`}
          />
          <a
            className="chip share-link"
            href={comparePath([firm.crd])}
            onClick={(e) => navigate(e, comparePath([firm.crd]))}
            title={`Compare ${firm.business_name || firm.legal_name} with other firms`}
          >
            Compare
          </a>
          <WatchButton firm={firm} snapshotDate={snapshot} />
          </div>
        </div>
        <p className="detail-sub">
          {firm.business_name && firm.business_name !== firm.legal_name && (
            <>{firm.legal_name} · </>
          )}
          CRD {firm.crd}
          {(firm.city || firm.state) && <> · {[firm.city, firm.state].filter(Boolean).join(', ')}</>}
          {asOf && (
            <>
              {' '}· <span title={archived ? 'Last SEC snapshot that still listed this firm' : 'Date of the SEC bulk data this page is built from'}>
                {archived ? `Last listed ${asOf}` : `Form ADV data as of ${asOf}`}
              </span>
            </>
          )}
        </p>
        {segment && (
          <div className="segment-row">
            <span className="segment-chip" title={SEGMENT_BY_ID[segment].description}>
              {SEGMENT_BY_ID[segment].label}
            </span>
            {tags.map((t) => (
              <span key={t.id} className="segment-tag" title={t.title}>
                {t.label}
              </span>
            ))}
          </div>
        )}
        {leverage && (
          <p className="detail-headline">{leverageHeadline(leverage, firm.aum_total, fmtCompactUsd)}</p>
        )}
        <p className="firm-summary">{summary}</p>
        <CompareStrip firm={firm} allFirms={allFirms} />
        {phone && tiles}
        <nav className="firm-tools" aria-label={`Tools for ${firm.business_name || firm.legal_name}`}>
          <a data-track="select_firm_tool" data-track-tool="report" data-track-location="profile" className="firm-tool primary" href={reportPath(firm.crd)} onClick={(e) => navigate(e, reportPath(firm.crd))}>
            <span className="firm-tool-title">Intelligence report</span>
            <span className="firm-tool-sub">Printable summary, peers, conflicts, sources</span>
          </a>
          <a data-track="select_firm_tool" data-track-tool="questionnaire" data-track-location="profile" className="firm-tool" href={diligencePath(firm.crd)} onClick={(e) => navigate(e, diligencePath(firm.crd))}>
            <span className="firm-tool-title">Due-diligence questions</span>
            <span className="firm-tool-sub">Firm-specific checklist with notes</span>
          </a>
          <a data-track="select_firm_tool" data-track-tool="benchmark" data-track-location="profile" className="firm-tool" href={benchmarkPath(firm.crd)} onClick={(e) => navigate(e, benchmarkPath(firm.crd))}>
            <span className="firm-tool-title">Benchmark</span>
            <span className="firm-tool-sub">Against a peer group you choose</span>
          </a>
          <a data-track="select_firm_tool" data-track-tool="fees" data-track-location="profile" className="firm-tool" href={`${BASE}fees?firm=${firm.crd}`} onClick={(e) => navigate(e, `${BASE}fees?firm=${firm.crd}`)}>
            <span className="firm-tool-title">Fee calculator</span>
            <span className="firm-tool-sub">Model this firm’s schedule from its brochure</span>
          </a>
        </nav>
      </div>

      <div className="doc-links">
        {host && (
          <OutboundLink
            href={site.url}
            sub={websiteNote(site)}
          >
            <FirmFavicon host={host} className="site-favicon" />
            {host}
          </OutboundLink>
        )}
        <OutboundLink href={iapdUrl(firm.crd)} sub="SEC / IAPD profile">
          adviserinfo.sec.gov
        </OutboundLink>
        {docs.advPdf && (
          <OutboundLink href={docs.advPdf} sub="full filing (PDF)">
            Form ADV
          </OutboundLink>
        )}
        {docs.crs && (
          <OutboundLink href={docs.crs} sub="relationship summary (PDF)">
            Form CRS
          </OutboundLink>
        )}
        {docs.brochures.map((b) => (
          <OutboundLink key={b.id} href={brochureUrl(b.id)} sub={`brochure · ${b.date}`}>
            {b.name.toLowerCase()}
          </OutboundLink>
        ))}
        {docs.loading && <span className="doc-loading">checking SEC filings…</span>}
      </div>

      {!phone && tiles}

      <LeverageCard profile={leverage} firm={firm} />
      <GrowthCard crd={firm.crd} segment={segment} />
      <DisclosuresCard key={`d${firm.crd}`} crd={firm.crd} firmName={firm.business_name || firm.legal_name} />
      <AdvisorsCard key={firm.crd} crd={firm.crd} />

      <FirmHistoryCard crd={firm.crd} />
      <OwnersCard crd={firm.crd} />
      <OwnershipChangesCard crd={firm.crd} />

      <div className="detail-grid">
        <div className="detail-card">
          <h2>Client mix</h2>
          {aumMixReported && (
            <>
              <h3 className="mix-subhead">Share of AUM</h3>
              <div className="mix-bars">
                {AUM_MIX_GROUPS.map(([field, label]) => {
                  const v = aumShare(firm, field)
                  if (v == null || v === 0) return null
                  return (
                    <div key={field} className="mix-row">
                      <span className="mix-label">{label}</span>
                      <span className="track"><span className="fill" style={{ width: `${Math.min(100, v)}%` }} /></span>
                      <span className="mix-pct">{Math.round(v)}%</span>
                    </div>
                  )
                })}
              </div>
              <h3 className="mix-subhead">Share of clients</h3>
            </>
          )}
          {mixReported ? (
            <div className="mix-bars">
              {CLIENT_MIX_FIELDS.map(([field, label]) => {
                const v = firm[field]
                if (v == null || v === 0) return null
                return (
                  <div key={field} className="mix-row">
                    <span className="mix-label">{label}</span>
                    <span className="track"><span className="fill" style={{ width: `${Math.min(100, v)}%` }} /></span>
                    <span className="mix-pct">{Math.round(v)}%</span>
                  </div>
                )
              })}
            </div>
          ) : (
            <p className="detail-empty">Not reported in this filing.</p>
          )}
        </div>

        {/* Compensation is short and the deal-structuring card often absent,
            so the two share the column beside Client mix instead of each
            claiming a full grid row and leaving a hole beside it. */}
        <div className="detail-stack">
        <div className="detail-card">
          <h2>Compensation & affiliations</h2>
          <div className="fee-chips">
            {firm.fee_pct_of_aum && <span className="fee-chip">% of AUM</span>}
            {firm.fee_performance_based && <span className="fee-chip">Performance-based</span>}
            {firm.fee_commissions && <span className="fee-chip">Commissions</span>}
            {!firm.fee_pct_of_aum && !firm.fee_performance_based && !firm.fee_commissions && (
              <span className="flag-none">No fee types reported</span>
            )}
          </div>
          <p className="detail-note">
            {firm.affil_count
              ? `${firm.affil_count} financial-industry affiliation${firm.affil_count > 1 ? 's' : ''} reported (Item 7.A).`
              : 'No financial-industry affiliations reported (Item 7.A).'}
          </p>
        </div>

        <DealStructuringCard crd={firm.crd} />
        </div>
        <PrivateFundsCard crd={firm.crd} />
        <Form13fCard crd={firm.crd} firmName={firm.business_name || firm.legal_name} />
        <AdvisorBiosCard crd={firm.crd} />
      </div>

      <RelatedList heading="Similar firms" firms={related.similar} />
      <RelatedList heading="Firms with similar AUM" firms={related.similarAum} />
      <RelatedList
        heading={firm.city ? `Other advisers in ${firm.city}` : 'Nearby advisers'}
        firms={related.sameCity}
        moreHref={related.cityHub ? advisersPath(related.cityHub.slug) : null}
        moreLabel={related.cityHub?.label}
      />
      <RelatedList
        heading={locationLabel ? `Other advisers in ${locationLabel}` : 'Other advisers'}
        firms={related.sameLocation}
        moreHref={related.hub ? advisersPath(related.hub.slug) : null}
        moreLabel={related.hub?.label}
      />
      {related.aumHub && (
        <p className="detail-note">
          <a href={advisersPath(related.aumHub.slug)} onClick={(e) => navigate(e, advisersPath(related.aumHub.slug))}>
            {related.aumHub.label}
          </a>
        </p>
      )}

      <p className="pulse-disclaimer">
        For informational purposes only. Open Disclosure is independent and is not affiliated with,
        endorsed by or acting on behalf of {firm.business_name || firm.legal_name}, the SEC or
        FINRA. The information on this page is derived from public records published by the U.S.
        government, principally the firm’s own regulatory filings, and is provided as is, without
        warranty as to its accuracy, completeness or timeliness. Segments, scores, rankings and
        comparisons are calculations performed by this site. Nothing on this page constitutes
        investment, legal or tax advice, a rating, or a recommendation to engage or avoid this firm
        or any individual associated with it, and a disclosure is not a finding of wrongdoing. Open
        Disclosure is not a consumer reporting agency, and the information may not be used for
        employment, credit, insurance or other purposes governed by the FCRA. Users are solely responsible for their interpretation of this information and should verify it
        against the official record on{' '}
        <a href={`https://adviserinfo.sec.gov/firm/summary/${firm.crd}`} target="_blank" rel="noreferrer">
          adviserinfo.sec.gov
        </a>
        .{' '}
        <a href={legalPath()} onClick={(e) => navigate(e, legalPath())}>
          Full disclaimer
        </a>{' '}
        ·{' '}
        <a href={BASE} onClick={(e) => navigate(e, BASE)}>
          Methodology and sources
        </a>{' '}
        ·{' '}
        <a href={contactHref(`Correction: ${firm.business_name || firm.legal_name} (CRD ${firm.crd})`)}>
          Report an error on this page
        </a>
      </p>
    </section>
  )
}
