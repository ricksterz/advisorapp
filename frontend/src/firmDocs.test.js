import { describe, expect, it } from 'vitest'

import { hasFormCrs } from './firmDocs.js'
import { crsUrl } from './sources.js'

const sec = { isSECRegistered: 'Y' }

describe('hasFormCrs', () => {
  it('is true for an SEC-registered adviser or dual registrant', () => {
    expect(hasFormCrs({ basicInformation: { crs: { crsType: 'IA' } }, orgScopeStatusFlags: sec })).toBe(true)
    expect(hasFormCrs({ basicInformation: { crs: { crsType: 'du' } }, orgScopeStatusFlags: sec })).toBe(true)
  })

  it('is false when IAPD has no CRS, the firm is not SEC-registered, or the summary is broker-dealer only', () => {
    // Vanguard Group (105958) and 400 Capital (160089) look like this: no crs object.
    expect(hasFormCrs({ basicInformation: { firmId: 105958 }, orgScopeStatusFlags: sec })).toBe(false)
    expect(hasFormCrs({ basicInformation: { crs: { crsType: 'IA' } }, orgScopeStatusFlags: { isSECRegistered: 'N' } })).toBe(
      false,
    )
    expect(hasFormCrs({ basicInformation: { crs: { crsType: 'bd' } }, orgScopeStatusFlags: sec })).toBe(false)
    expect(hasFormCrs(null)).toBe(false)
  })

  it('builds the same PDF URL IAPD links, without probing it', () => {
    expect(crsUrl(106715)).toBe('https://reports.adviserinfo.sec.gov/crs/crs_106715.pdf')
  })
})
