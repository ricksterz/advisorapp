import { useMemo } from 'react'

import { crdSet, listedFirmPath } from '../activeFirms.js'
import { navigate, pulsePath } from '../router.js'
import { MethodologyFootnote, PulseDisclaimer, TrendLine } from './PulsePage.jsx'
import { concentrationSeries, deltaView, fmtCompactUsd, fmtCount, fmtPct, fmtQuarter, PULSE_META, usePulseStats } from '../pulse.js'
import { usePrivateFundStats } from '../privateFunds.js'
import { useServiceProviders } from '../serviceProviders.js'
import { useIndividualDisclosureStats } from '../individualDisclosures.js'
import { fmtFormDQuarter, useFormDStats } from '../formD.js'

export function PulseBackLink() {
  const path = pulsePath()
  return (
    <a className="back-link" href={path} onClick={(e) => navigate(e, path)}>
      ← Industry Pulse
    </a>
  )
}

function DrilldownShell({ title, tagline, methodology, children }) {
  const stats = usePulseStats()
  if (stats === undefined) return <div className="state">Loading industry data…</div>
  if (stats === null) return <div className="state">Industry statistics are not available in this build.</div>
  return (
    <section className="pulse" aria-label={title}>
      <PulseBackLink />
      <div className="page-head">
        <h1>{title}</h1>
        <p className="page-tagline">
          {tagline} <span className="as-of">as of {fmtQuarter(stats.as_of)} · quarterly</span>
        </p>
        <PulseDisclaimer />
      </div>
      {children(stats)}
      <MethodologyFootnote metrics={methodology} />
    </section>
  )
}

const qLabel = (s) => fmtQuarter(s.quarter)
const bandShare = (entry, id) => entry?.bands.find((b) => b.id === id)?.share ?? null

// Shown on the private-funds page, where service providers are a sub-topic.
// The full league tables live on their own page — this is the entry point,
// not a second copy of them, so the two can never disagree.
function ProviderTeaser() {
  const stats = useServiceProviders()
  if (!stats?.roles?.length) return null
  const path = pulsePath('service-providers')
  return (
    <div className="detail-card">
      <h2>Service-provider concentration</h2>
      <div className="pulse-bars">
        {stats.roles.map((r) => {
          const lead = r.providers[0]
          if (!lead) return null
          return (
            <div key={r.role} className="pattern-row">
              <span className="pattern-label wide">{r.label}</span>
              <span className="pattern-pct wide">
                {lead.name} · {fmtCount(lead.firms)} advisers
              </span>
            </div>
          )
        })}
      </div>
      <p className="detail-note">
        The most-used provider in each role.{' '}
        <a href={path} onClick={(e) => navigate(e, path)}>
          See the full league tables →
        </a>
      </p>
    </div>
  )
}

export function DrilldownServiceProviders() {
  const stats = useServiceProviders()
  if (stats === undefined) return <div className="state">Loading service-provider data…</div>
  if (stats === null) {
    return <div className="state">Service-provider statistics are not available in this build.</div>
  }

  return (
    <section className="pulse" aria-label="Service providers">
      <PulseBackLink />
      <div className="page-head">
        <h1>Service providers</h1>
        <p className="page-tagline">
          The auditors, custodians, prime brokers, administrators and marketers named in private-fund
          filings, ranked by how many advisers use each.
        </p>
        <PulseDisclaimer />
      </div>

      {stats.roles.map((role) => {
        const maxFirms = Math.max(...role.providers.map((p) => p.firms))
        return (
          <div className="detail-card" key={role.role}>
            <h2>{role.label}</h2>
            <table className="pulse-table">
              <thead>
                <tr>
                  <th>Provider</th>
                  <th className="num">Advisers</th>
                  <th className="num">Funds</th>
                  <th className="num">Gross asset value</th>
                </tr>
              </thead>
              <tbody>
                {role.providers.map((p) => (
                  <tr key={p.name}>
                    <td>
                      {p.name}
                      <span className="track provider-bar" aria-hidden="true">
                        <span className="fill" style={{ width: `${(p.firms / maxFirms) * 100}%` }} />
                      </span>
                    </td>
                    <td className="num">{fmtCount(p.firms)}</td>
                    <td className="num">{fmtCount(p.funds)}</td>
                    <td className="num">{p.gav ? fmtCompactUsd(p.gav) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      })}

      <p className="pulse-disclaimer">
        Every private fund names its service providers on Form ADV Schedule D 7.B.1; these tables
        count those filings. “Advisers” counts distinct advisory firms naming that provider — the
        honest measure of reach, since one adviser can route hundreds of funds to the same
        custodian. Gross asset value excludes feeder funds, because a master fund and its feeders
        report the same underlying capital, and it reflects the size of the funds serviced rather
        than assets the provider itself holds. Providers are grouped as the legal entities that
        appear in filings, not rolled up into parent brands: “Goldman Sachs &amp; Co. LLC”, “Goldman
        Sachs Bank USA” and “Goldman Sachs International” do different jobs and are counted apart.
        Spelling, spacing and punctuation variants of one entity are merged for grouping only — the
        stored filings keep their exact wording.
      </p>
    </section>
  )
}

export function DrilldownAdvisers() {
  return (
    <DrilldownShell
      title="Adviser counts & growth"
      tagline="Registrations, withdrawals, and where advisers are based."
      methodology={['firms', 'registrations', 'new_cohort']}
    >
      {(stats) => {
        const { series, states, new_cohort: cohort } = stats
        const maxFirms = Math.max(...series.map((s) => s.firms))
        const maxState = Math.max(...states.map((s) => s.firms))
        return (
          <>
            <div className="detail-card">
              <h2>Active advisers by quarter</h2>
              <div className="pulse-bars">
                {series.map((s) => (
                  <div key={s.quarter} className="pattern-row">
                    <span className="pattern-label wide">{qLabel(s)}</span>
                    <span className="track">
                      <span className="fill" style={{ width: `${(s.firms / maxFirms) * 100}%` }} />
                    </span>
                    <span className="pattern-pct wide">{fmtCount(s.firms)}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="detail-card">
              <h2>Appearances vs withdrawals</h2>
              <table className="pulse-table">
                <thead>
                  <tr><th>Quarter</th><th className="num">Appeared</th><th className="num">Disappeared</th><th className="num">ADV-W filings</th></tr>
                </thead>
                <tbody>
                  {series.map((s) => (
                    <tr key={s.quarter}>
                      <td>{qLabel(s)}</td>
                      <td className="num">{fmtCount(s.appeared)}</td>
                      <td className="num">{fmtCount(s.disappeared)}</td>
                      <td className="num">{fmtCount(s.withdrawals)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="detail-note">
                “Appeared”/“disappeared” compare consecutive quarter snapshots; ADV-W counts actual
                withdrawal filings. The measures come from different filings and need not agree.
              </p>
            </div>

            {cohort && (
              <div className="detail-card">
                <h2>New registrant cohort</h2>
                <p className="detail-note">
                  {fmtCount(cohort.new.firms)} firms registered for the first time in{' '}
                  {fmtQuarter(cohort.quarter)} — how they compare to the{' '}
                  {fmtCount(cohort.database.firms)}-firm database they joined, not just how many
                  there were.
                </p>
                <table className="pulse-table">
                  <thead>
                    <tr>
                      <th></th>
                      <th className="num">New this quarter</th>
                      <th className="num">Full database</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td>Median AUM</td>
                      <td className="num">{fmtCompactUsd(cohort.new.median_aum)}</td>
                      <td className="num">{fmtCompactUsd(cohort.database.median_aum)}</td>
                    </tr>
                    <tr>
                      <td>Under $100M AUM</td>
                      <td className="num">{fmtPct(bandShare(cohort.new, 'lt100m'))}</td>
                      <td className="num">{fmtPct(bandShare(cohort.database, 'lt100m'))}</td>
                    </tr>
                    <tr>
                      <td>$10B+ AUM</td>
                      <td className="num">{fmtPct(bandShare(cohort.new, '10b+'))}</td>
                      <td className="num">{fmtPct(bandShare(cohort.database, '10b+'))}</td>
                    </tr>
                    <tr>
                      <td>Has a disclosure</td>
                      <td className="num">{fmtPct(cohort.new.pct_disclosure)}</td>
                      <td className="num">{fmtPct(cohort.database.pct_disclosure)}</td>
                    </tr>
                    <tr>
                      <td>AUM-based fee</td>
                      <td className="num">{fmtPct(cohort.new.fee_pct_of_aum)}</td>
                      <td className="num">{fmtPct(cohort.database.fee_pct_of_aum)}</td>
                    </tr>
                    <tr>
                      <td>Performance-based fee</td>
                      <td className="num">{fmtPct(cohort.new.fee_performance_based)}</td>
                      <td className="num">{fmtPct(cohort.database.fee_performance_based)}</td>
                    </tr>
                  </tbody>
                </table>
                <p className="detail-note">
                  “New this quarter” is the same appeared-CRD set as the table above, characterized
                  rather than just counted. Figures reflect each firm’s filing as of{' '}
                  {fmtQuarter(cohort.quarter)}, not necessarily when it first registered — a firm
                  that filed late can appear in a later quarter’s snapshot than the one it actually
                  joined.
                </p>
              </div>
            )}

            <div className="detail-card">
              <h2>Top states by adviser count</h2>
              <div className="pulse-bars">
                {states.map((st) => (
                  <div key={st.state} className="pattern-row">
                    <span className="pattern-label">{st.state}</span>
                    <span className="track">
                      <span className="fill" style={{ width: `${(st.firms / maxState) * 100}%` }} />
                    </span>
                    <span className="pattern-pct wide">{fmtCount(st.firms)}</span>
                    <TrendLine values={st.series} width={70} height={20} />
                  </div>
                ))}
              </div>
            </div>
          </>
        )
      }}
    </DrilldownShell>
  )
}

const BAND_ORDER = ['lt100m', '100m-1b', '1b-10b', '10b+']

export function DrilldownAssets() {
  return (
    <DrilldownShell
      title="Assets & AUM bands"
      tagline="The middle of the market, concentration at the top, and movement between size bands."
      methodology={['concentration', 'median_aum']}
    >
      {(stats) => {
        const { series, band_migration: migration } = stats
        const latest = series[series.length - 1]
        const shares = concentrationSeries(series)
        return (
          <>
            <div className="detail-card">
              <h2>Median firm AUM & concentration</h2>
              <table className="pulse-table">
                <thead>
                  <tr><th>Quarter</th><th className="num">Median firm AUM</th><th className="num">AUM share at $1B+ firms</th><th className="num">Firms</th></tr>
                </thead>
                <tbody>
                  {series.map((s, i) => (
                    <tr key={s.quarter}>
                      <td>{qLabel(s)}</td>
                      <td className="num">{fmtCompactUsd(s.median_aum)}</td>
                      <td className="num">{fmtPct(shares[i])}</td>
                      <td className="num">{fmtCount(s.firms)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="detail-note">
                No gross AUM total is shown: summed regulatory AUM double-counts fund complexes
                and sub-advised assets, so a concentration ratio and the median are the honest
                scale measures here.
              </p>
            </div>

            <div className="detail-card">
              <h2>Firms by AUM band ({qLabel(latest)})</h2>
              <div className="pulse-bars">
                {latest.bands.map((b) => (
                  <div key={b.id} className="pattern-row">
                    <span className="pattern-label wide">{b.label}</span>
                    <span className="track">
                      <span
                        className="fill"
                        style={{ width: `${(b.firms / Math.max(...latest.bands.map((x) => x.firms))) * 100}%` }}
                      />
                    </span>
                    <span className="pattern-pct wide">{fmtCount(b.firms)}</span>
                  </div>
                ))}
              </div>
            </div>

            {migration && (
              <div className="detail-card">
                <h2>
                  Band migration, {fmtQuarter(migration.from_quarter)} → {fmtQuarter(migration.to_quarter)}
                </h2>
                <table className="pulse-table">
                  <thead>
                    <tr>
                      <th>From \ To</th>
                      {BAND_ORDER.map((b) => (
                        <th key={b} className="num">{latest.bands.find((x) => x.id === b)?.label ?? b}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {BAND_ORDER.map((from) => (
                      <tr key={from}>
                        <td>{latest.bands.find((x) => x.id === from)?.label ?? from}</td>
                        {BAND_ORDER.map((to) => {
                          const n = migration.matrix[from]?.[to] ?? 0
                          return (
                            <td key={to} className={`num ${from !== to && n > 0 ? 'migrated' : ''}`}>
                              {n ? fmtCount(n) : '—'}
                            </td>
                          )
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="detail-note">
                  Same firm observed in both quarters; off-diagonal cells are firms that changed
                  size band over the period.
                </p>
              </div>
            )}
          </>
        )
      }}
    </DrilldownShell>
  )
}

export function DrilldownPrivateFunds({ firms }) {
  const stats = usePrivateFundStats()
  const listed = useMemo(() => crdSet(firms), [firms])
  if (stats === undefined) return <div className="state">Loading industry data…</div>
  if (stats === null) return <div className="state">Industry statistics are not available in this build.</div>

  const {
    fund_types: fundTypes,
    domicile,
    top_firms: topFirms,
    total_funds: totalFunds,
    total_firms: totalFirms,
    quarters,
    series,
    fund_count_kpi: fundCountKpi,
  } = stats
  const maxTypeCount = Math.max(...fundTypes.map((t) => t.count))
  const maxDomicileCount = Math.max(...domicile.map((d) => d.count))
  const qoq = deltaView(fundCountKpi?.qoq)
  const yoy = deltaView(fundCountKpi?.yoy)
  const maxSeriesCount = series?.length ? Math.max(...series.map((s) => s.total_funds)) : 0

  return (
    <section className="pulse" aria-label="Private funds">
      <PulseBackLink />
      <div className="page-head">
        <h1>Private funds</h1>
        <p className="page-tagline">
          {fmtCount(totalFunds)} funds across {fmtCount(totalFirms)} advisers, from Form ADV Schedule
          D 7.B.1. <span className="as-of">as of {stats.as_of}</span>
        </p>
        <PulseDisclaimer />
      </div>

      {series?.length > 1 && (
        <div className="detail-card">
          <h2>
            Fund count by quarter
            {qoq && (
              <span className={`kpi-delta ${qoq.tone}`} title="Fund count change">
                {' '}
                <span aria-hidden="true">{qoq.arrow}</span> {qoq.text} QoQ
              </span>
            )}
            {yoy && (
              <span className={`kpi-delta ${yoy.tone}`} title="Fund count change">
                {' '}
                <span aria-hidden="true">{yoy.arrow}</span> {yoy.text} YoY
              </span>
            )}
          </h2>
          <div className="pulse-bars">
            {series.map((s) => (
              <div key={s.quarter} className="pattern-row">
                <span className="pattern-label wide">{fmtQuarter(s.quarter)}</span>
                <span className="track">
                  <span className="fill" style={{ width: `${(s.total_funds / maxSeriesCount) * 100}%` }} />
                </span>
                <span className="pattern-pct wide">{fmtCount(s.total_funds)}</span>
              </div>
            ))}
          </div>
          <p className="detail-note">
            Published for the same {quarters?.length ?? 0} quarters as the rest of Industry Pulse —
            gated on the same completeness threshold (see the main Pulse page's Methodology), not
            recomputed separately for private funds.
          </p>
        </div>
      )}

      <div className="detail-card">
        <h2>Funds by type</h2>
        <div className="pulse-bars">
          {fundTypes.map((t) => (
            <div key={t.type} className="pattern-row">
              <span className="pattern-label wide">{t.type}</span>
              <span className="track">
                <span className="fill" style={{ width: `${(t.count / maxTypeCount) * 100}%` }} />
              </span>
              <span className="pattern-pct wide">
                {fmtCount(t.count)} · {fmtCompactUsd(t.gav)} median {fmtCompactUsd(t.median_gav)}
              </span>
            </div>
          ))}
        </div>
        <p className="detail-note">
          No total gross asset value is shown across fund types: a fund complex's master fund and its
          feeder funds both report the same underlying capital, so feeder funds are excluded from
          every count and GAV figure here — a fund counted once, not once per feeder. Verified against
          the SEC's own published figures: with feeders included this count overstates the SEC's
          number by 5.6%; excluding them lands within 0.2%. A fund whose adviser discloses it as a
          subadviser could in theory also appear on another firm's schedule — a smaller, unresolved
          edge case.
        </p>
      </div>

      <div className="detail-card">
        <h2>Fund domicile</h2>
        <div className="pulse-bars">
          {domicile.map((d) => (
            <div key={d.domicile} className="pattern-row">
              <span className="pattern-label wide">{d.domicile}</span>
              <span className="track">
                <span className="fill" style={{ width: `${(d.count / maxDomicileCount) * 100}%` }} />
              </span>
              <span className="pattern-pct wide">{fmtCount(d.count)}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="detail-card">
        <h2>Advisers by number of funds</h2>
        <table className="pulse-table">
          <thead>
            <tr><th>Adviser</th><th className="num">Funds</th><th className="num">GAV</th></tr>
          </thead>
          <tbody>
            {topFirms.map((f) => {
              const path = listedFirmPath(f.crd, listed)
              const label = f.name || `CRD ${f.crd}`
              return (
                <tr key={f.crd}>
                  <td>
                    {path ? (
                      <a href={path} onClick={(e) => navigate(e, path)}>
                        {label}
                      </a>
                    ) : (
                      label
                    )}
                  </td>
                  <td className="num">{fmtCount(f.fund_count)}</td>
                  <td className="num">{fmtCompactUsd(f.gav)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      <ProviderTeaser />

      <p className="pulse-disclaimer">
        Fund counts and GAV reflect each adviser’s most recent Schedule D 7.B.1 filing on file,
        not a live feed — see the Methodology note on the main Industry Pulse page for how ADV
        filings are reconstructed into a point-in-time view.
      </p>
    </section>
  )
}

export function DrilldownDisclosures() {
  const pulseStats = usePulseStats()
  const indvlStats = useIndividualDisclosureStats()
  if (pulseStats === undefined || indvlStats === undefined) return <div className="state">Loading industry data…</div>
  if (pulseStats === null) return <div className="state">Industry statistics are not available in this build.</div>

  const { series, as_of: asOf } = pulseStats
  const maxCategoryShare = indvlStats
    ? Math.max(...indvlStats.categories.map((c) => c.pct_of_individuals ?? 0))
    : 0

  return (
    <section className="pulse" aria-label="Disclosures">
      <PulseBackLink />
      <div className="page-head">
        <h1>Disclosures</h1>
        <p className="page-tagline">
          Firm-level trends from Form ADV Item 11, and individual-level category breakdown from
          the SEC’s bulk adviser feed. <span className="as-of">as of {fmtQuarter(asOf)}</span>
        </p>
        <PulseDisclaimer />
      </div>

      <div className="detail-card">
        <h2>{PULSE_META.pct_disclosure.label}, by quarter</h2>
        <table className="pulse-table">
          <thead>
            <tr><th>Quarter</th><th className="num">Share of firms</th><th className="num">Firms</th></tr>
          </thead>
          <tbody>
            {series.map((s) => (
              <tr key={s.quarter}>
                <td>{fmtQuarter(s.quarter)}</td>
                <td className="num">{fmtPct(s.pct_disclosure)}</td>
                <td className="num">{fmtCount(s.firms)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="detail-note">
          “Disclosures” counts affirmative answers to Form ADV Item 11 — criminal, regulatory, and
          civil-judicial events, including matters that were settled, dismissed, or involve
          affiliates rather than the firm itself. A disclosure is a reason to read the underlying
          record, not a finding of wrongdoing.
        </p>
      </div>

      {indvlStats && (
        <div className="detail-card">
          <h2>Individual-level disclosure categories</h2>
          <p className="detail-note">
            {fmtPct(indvlStats.flagged_rate)} of {fmtCount(indvlStats.total_individuals)} individuals in
            the SEC’s bulk adviser feed have at least one flagged category, as of {indvlStats.as_of}.
          </p>
          <div className="pulse-bars">
            {indvlStats.categories.map((c) => (
              <div key={c.key} className="pattern-row">
                <span className="pattern-label wide">{c.label}</span>
                <span className="track">
                  <span
                    className="fill"
                    style={{ width: `${((c.pct_of_individuals ?? 0) / maxCategoryShare) * 100}%` }}
                  />
                </span>
                <span className="pattern-pct wide">
                  {fmtCount(c.count)} · {fmtPct(c.pct_of_individuals)}
                </span>
              </div>
            ))}
          </div>
          <p className="detail-note">
            From the SEC’s bulk individual-adviser feed: Y/N category flags only, no narrative,
            date, or dollar detail, and not a count of distinct events — a person flagged for
            “Customer complaint” may have one or many. Each category is a share of every
            individual in the feed, not just the flagged ones. Real detail lives on each
            individual’s IAPD summary page, linked from the disclosure badge on their firm’s
            Advisor bios card.
          </p>
        </div>
      )}
    </section>
  )
}

export function DrilldownCapitalFormation() {
  const stats = useFormDStats()
  if (stats === undefined) return <div className="state">Loading industry data…</div>
  if (stats === null) return <div className="state">Capital-formation data is not available in this build.</div>

  const { series, fund_types: fundTypes, industries, states, placement_agents: agents } = stats
  const latest = series[series.length - 1]
  const maxType = Math.max(...fundTypes.map((t) => t.offerings), 1)
  const maxIndustry = Math.max(...industries.map((i) => i.offerings), 1)
  const maxState = Math.max(...states.map((s) => s.offerings), 1)
  const maxAgent = Math.max(...agents.map((a) => a.offerings), 1)

  return (
    <section className="pulse" aria-label="Capital formation">
      <PulseBackLink />
      <div className="page-head">
        <h1>Capital formation</h1>
        <p className="page-tagline">
          New exempt offerings from SEC Form D filings.{' '}
          <span className="as-of">as of {fmtFormDQuarter(stats.as_of)}</span>
        </p>
        <PulseDisclaimer />
      </div>

      {series.length > 1 ? (
        <div className="detail-card">
          <h2>New offerings by quarter</h2>
          <table className="pulse-table">
            <thead>
              <tr>
                <th>Quarter</th>
                <th className="num">New offerings</th>
                <th className="num">Median raised</th>
                <th className="num">Pooled funds</th>
              </tr>
            </thead>
            <tbody>
              {series.map((s) => (
                <tr key={s.quarter}>
                  <td>{fmtFormDQuarter(s.quarter)}</td>
                  <td className="num">{fmtCount(s.offerings)}</td>
                  <td className="num">{fmtCompactUsd(s.median_raised)}</td>
                  <td className="num">{fmtCount(s.pooled_fund_offerings)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="detail-card">
          <h2>{fmtFormDQuarter(latest.quarter)} at a glance</h2>
          <div className="pulse-bars">
            <div className="pattern-row">
              <span className="pattern-label wide">New offerings</span>
              <span className="pattern-pct wide">{fmtCount(latest.offerings)}</span>
            </div>
            <div className="pattern-row">
              <span className="pattern-label wide">Median raised</span>
              <span className="pattern-pct wide">{fmtCompactUsd(latest.median_raised)}</span>
            </div>
            <div className="pattern-row">
              <span className="pattern-label wide">Not yet raised</span>
              <span className="pattern-pct wide">{fmtCount(latest.not_yet_raised)}</span>
            </div>
            <div className="pattern-row">
              <span className="pattern-label wide">Pooled funds</span>
              <span className="pattern-pct wide">{fmtCount(latest.pooled_fund_offerings)}</span>
            </div>
          </div>
          <p className="detail-note">
            Only one quarter of Form D data is loaded, so no trend is shown yet. These files are
            downloaded by hand (SEC blocks automated clients on this dataset); adding more
            quarters is just a matter of dropping them in and re-running the refresh.
          </p>
        </div>
      )}

      <div className="detail-card">
        <h2>Pooled funds by type</h2>
        <div className="pulse-bars">
          {fundTypes.map((t) => (
            <div key={t.type} className="pattern-row">
              <span className="pattern-label wide">{t.type}</span>
              <span className="track">
                <span className="fill" style={{ width: `${(t.offerings / maxType) * 100}%` }} />
              </span>
              <span className="pattern-pct wide">
                {fmtCount(t.offerings)} · median {fmtCompactUsd(t.median_raised)}
              </span>
            </div>
          ))}
        </div>
        <p className="detail-note">
          Medians cover offerings that have raised something. An issuer typically files Form D when
          an offering opens, before any capital is committed, so a large minority report $0 sold —
          counting those would pull the median to zero for whole categories rather than describing
          a typical raise.
        </p>
        <p className="detail-note">
          Form D fund types are self-selected by the issuer and are a separate disclosure from the
          Form ADV Schedule D 7.B.1 private-fund census shown under Private funds — the two count
          different things and will not tie out.
        </p>
      </div>

      <div className="detail-card">
        <h2>Offerings by industry</h2>
        <div className="pulse-bars">
          {industries.map((i) => (
            <div key={i.industry} className="pattern-row">
              <span className="pattern-label wide">{i.industry}</span>
              <span className="track">
                <span className="fill" style={{ width: `${(i.offerings / maxIndustry) * 100}%` }} />
              </span>
              <span className="pattern-pct wide">{fmtCount(i.offerings)}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="detail-card">
        <h2>Issuer home state</h2>
        <div className="pulse-bars">
          {states.map((s) => (
            <div key={s.state} className="pattern-row">
              <span className="pattern-label">{s.state}</span>
              <span className="track">
                <span className="fill" style={{ width: `${(s.offerings / maxState) * 100}%` }} />
              </span>
              <span className="pattern-pct wide">{fmtCount(s.offerings)}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="detail-card">
        <h2>Most-named placement agents</h2>
        <div className="pulse-bars">
          {agents.map((a) => (
            <div key={`${a.name}-${a.crd ?? 'nocrd'}`} className="pattern-row">
              <span className="pattern-label wide">{a.name}</span>
              <span className="track">
                <span className="fill" style={{ width: `${(a.offerings / maxAgent) * 100}%` }} />
              </span>
              <span className="pattern-pct wide">{fmtCount(a.offerings)}</span>
            </div>
          ))}
        </div>
        <p className="detail-note">
          Brokers named as recipients of sales compensation, ranked by number of offerings.
          Recipients are overwhelmingly broker-dealers rather than the registered investment
          advisers profiled elsewhere on this site, so this is shown industry-wide only and is not
          attached to firm pages.
        </p>
      </div>

      <p className="pulse-disclaimer">
        Counts and amounts cover NEW offerings only. A Form D amendment (D/A) restates an ongoing
        offering’s cumulative amount sold rather than reporting new capital, so including
        amendments would count the same dollars repeatedly — {fmtCount(stats.amendments_excluded)}{' '}
        amendment filings are excluded from every figure above. Amounts are self-reported and
        highly skewed by a handful of very large offerings, which is why counts and medians lead
        here rather than totals.
      </p>
    </section>
  )
}
