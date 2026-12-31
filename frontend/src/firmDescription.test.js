import { describe, expect, it } from 'vitest'

import { firmDescription } from './components/FirmDetail.jsx'

describe('firmDescription', () => {
  it('matches the description etl/firm_prerender.py writes into the served page', () => {
    // Same firm as etl/tests/test_firm_prerender.py.
    const firm = {
      crd: 151736,
      business_name: 'PATHSTONE',
      legal_name: 'PATHSTONE FAMILY OFFICE, LLC',
      state: 'NJ',
      aum_mix: [83, 0, 10, 7],
      aum_total: 110_000_000_000,
      employees_total: 704,
      disciplinary_flag_count: 1,
    }
    const desc = firmDescription(firm)
    expect(desc.startsWith('PATHSTONE (CRD 151736): $110B AUM, 704 employees, 1 Item 11 yes')).toBe(true)
    expect(desc.length).toBeLessThanOrEqual(155)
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
    const desc = firmDescription(firm, true)
    expect(desc.startsWith('Archival: H.M. PAYSON (CRD 2993):')).toBe(true)
    expect(desc).toContain('Last listed 2026-09-10')
    expect(desc.length).toBeLessThanOrEqual(155)
  })
})
