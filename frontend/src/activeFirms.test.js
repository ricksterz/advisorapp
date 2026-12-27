import { describe, expect, it } from 'vitest'

import { advisorPath, crdSet, isListedCrd, listedEmployerCrd, listedFirmPath } from './activeFirms.js'
import { firmPath } from './router.js'

const LISTED = crdSet([{ crd: 105958 }, { crd: 111111 }])

describe('listed firm paths', () => {
  it('builds a profile path only for CRDs in the active snapshot', () => {
    expect(listedFirmPath(105958, LISTED)).toBe(firmPath(105958))
    expect(listedFirmPath(286093, LISTED)).toBeNull()
    expect(isListedCrd(286093, LISTED)).toBe(false)
  })

  it('treats a missing firm list as no linkable profiles', () => {
    expect(listedFirmPath(105958, crdSet(null))).toBeNull()
    expect(listedFirmPath(105958, undefined)).toBeNull()
  })
})

describe('listedEmployerCrd', () => {
  it('skips a delisted first employer and uses the next listed firm', () => {
    const entry = [42, 'Ada Advisor', [286093, 105958]]
    expect(listedEmployerCrd(entry, LISTED)).toBe(105958)
  })

  it('returns null when every employer is absent from firms.json', () => {
    expect(listedEmployerCrd([42, 'Ada Advisor', [286093]], LISTED)).toBeNull()
    expect(listedEmployerCrd([42, 'Ada Advisor', []], LISTED)).toBeNull()
  })
})

describe('advisorPath', () => {
  it('does not emit a /firm/<crd> URL for a delisted employer', () => {
    expect(advisorPath([42, 'Ada Advisor', [286093]], LISTED)).toBeNull()
    expect(advisorPath([42, 'Ada Advisor', [286093, 105958]], LISTED)).toBe(
      `${firmPath(105958)}?advisor=42`,
    )
  })
})
