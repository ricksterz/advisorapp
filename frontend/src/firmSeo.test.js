import { describe, expect, it } from 'vitest'

import { firmDescription, firmSummary, firmTitle, relatedFirms } from './firmSeo.js'

const PATHSTONE = {
  crd: 151736,
  business_name: 'PATHSTONE',
  legal_name: 'PATHSTONE FAMILY OFFICE, LLC',
  state: 'NJ',
  aum_mix: [83, 0, 10, 7],
  aum_total: 110_000_000_000,
  aum_discretionary: 65_000_000_000,
  employees_total: 704,
  employees_advisory: 365,
  accounts_total: 27165,
  fee_pct_of_aum: true,
  fee_performance_based: true,
  disciplinary_flag_count: 1,
  pct_clients_hnw_individuals: 70,
  pct_clients_individuals: 20,
}

describe('firm SEO strings', () => {
  it('matches the title and description etl/firm_prerender.py writes', () => {
    expect(firmTitle(PATHSTONE)).toBe('PATHSTONE (CRD 151736, NJ): AUM, Fees & Disclosures | Open Disclosure')
    const desc = firmDescription(PATHSTONE)
    expect(desc.startsWith('PATHSTONE (CRD 151736): $110B AUM, 704 employees, 1 Item 11 yes')).toBe(true)
    expect(desc.length).toBeLessThanOrEqual(155)
    expect(desc).toContain('NJ')
  })

  it('marks an archival snapshot and the last listed date', () => {
    const firm = {
      crd: 2993,
      business_name: 'H.M. PAYSON',
      legal_name: 'H. M. PAYSON & CO.',
      state: 'FL',
      aum_total: 9_089_039_931,
      employees_advisory: 29,
      disciplinary_flag_count: 0,
      last_seen: '2026-09-10',
    }
    expect(firmTitle(firm, true)).toBe('H.M. PAYSON (CRD 2993, FL): archival AUM & disclosures | Open Disclosure')
    const desc = firmDescription(firm, true)
    expect(desc.startsWith('Archival: H.M. PAYSON (CRD 2993):')).toBe(true)
    expect(desc).toContain('$9.1B AUM')
    expect(desc).toContain('Last listed 2026-09-10')
    expect(desc.length).toBeLessThanOrEqual(155)
    const summary = firmSummary(firm, { archived: true })
    expect(summary).toContain('not in the current SEC registered-adviser snapshot')
    expect(summary).toContain('Last-known regulatory AUM is $9.1B')
  })

  it('writes a data-driven summary without inventing missing fields', () => {
    const text = firmSummary(PATHSTONE, {
      growth: { entry: { a10: 55.2, r10: 100 }, rankFloor: 1e8 },
      funds: [{ name: 'PATHSTONE FUND', providers: [{ role: 'custodian', name: 'STATE STREET BANK & TRUST COMPANY' }] }],
    })
    expect(text).toContain('PATHSTONE (CRD 151736) is a wealth manager based in NJ.')
    expect(text).toContain('Regulatory AUM is $110B, 59% discretionary.')
    expect(text).toContain('STATE STREET BANK & TRUST COMPANY named as custodian')
    const sparse = firmSummary({ crd: 1, legal_name: 'SPARSE LLC' })
    expect(sparse).toContain('SPARSE LLC (CRD 1) is an SEC-registered investment adviser.')
    expect(sparse).not.toContain('Regulatory AUM')
  })
})

describe('relatedFirms', () => {
  it('links only to CRDs in the active firm list', () => {
    const firms = Array.from({ length: 12 }, (_, i) => ({
      crd: i + 1,
      legal_name: `FIRM ${i + 1}`,
      state: i === 11 ? 'CA' : 'NY',
      aum_total: 1e9 + i * 1e7,
      aum_mix: [80, 0, 0, 20],
    }))
    const related = relatedFirms(firms[4], firms)
    const linked = [...related.similar, ...related.similarAum, ...related.sameLocation].map((f) => f.crd)
    expect(linked.length).toBeGreaterThan(0)
    expect(linked.every((crd) => firms.some((f) => f.crd === crd) && crd !== 5)).toBe(true)
    expect(related.hub.path).toBe('advisers/ny')
  })
})
