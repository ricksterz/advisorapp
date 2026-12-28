import { describe, expect, it } from 'vitest'

import {
  ARCHIVE_BANNER_BODY,
  ARCHIVE_BANNER_TITLE,
  findArchivedFirm,
  resolveFirm,
} from './archivedFirms.js'

const ACTIVE = [{ crd: 105958, legal_name: 'VANGUARD' }]
const ARCHIVE = {
  firms: [{ crd: 2993, legal_name: 'H. M. PAYSON & CO.', last_seen: '2026-09-10' }],
}

describe('archival firm copy', () => {
  it('says the firm is no longer SEC-registered and why the page remains', () => {
    expect(ARCHIVE_BANNER_TITLE).toBe('No longer SEC-registered')
    expect(ARCHIVE_BANNER_BODY).toMatch(/closed, merged, or transitioned to state registration/)
    expect(`${ARCHIVE_BANNER_TITLE} ${ARCHIVE_BANNER_BODY}`.toLowerCase()).not.toMatch(
      /defunct|terminated/,
    )
  })
})

describe('resolveFirm', () => {
  it('prefers the active snapshot over an archival record', () => {
    expect(resolveFirm(ACTIVE, ARCHIVE, 105958)).toEqual({
      firm: ACTIVE[0],
      archived: false,
    })
  })

  it('returns the archival snapshot when the CRD has left firms.json', () => {
    expect(resolveFirm(ACTIVE, ARCHIVE, 2993)).toEqual({
      firm: ARCHIVE.firms[0],
      archived: true,
    })
    expect(findArchivedFirm(ARCHIVE, 2993).legal_name).toBe('H. M. PAYSON & CO.')
  })

  it('returns no firm for a CRD that is neither listed nor archived', () => {
    expect(resolveFirm(ACTIVE, ARCHIVE, 1)).toEqual({ firm: undefined, archived: false })
  })
})
